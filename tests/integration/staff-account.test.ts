import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { AUTH_FAILURE_MESSAGE } from "@/lib/auth/errors";
import type { SessionClaims } from "@/lib/auth/types";
import { hmacEmailLookup } from "@/lib/crypto/pii";
import { migrator } from "@/lib/db/migrator";
import { withRls } from "@/lib/db/rls";
import { STAFF_ORGANIZATION } from "@/lib/db/program-labels";
import { env } from "@/lib/env";
import { listDirectory } from "@/lib/directory/list";
import { saveDirectoryPrivacy } from "@/lib/directory/privacy";
import { deleteDirectoryRowsForUserIds } from "@/tests/helpers/directory-cleanup";
import { claimsFor } from "@/tests/helpers/prd-matrix";
import {
  STAFF_EMAIL_TAKEN,
  createStaffAccount,
} from "@/lib/registration/staff-account";

const MARKER = `staff-acct-${randomUUID()}`;
const USER_AGENT = `vitest-${MARKER}`;

function superAdmin(): SessionClaims {
  return {
    ...claimsFor("super_admin")!,
    userId: randomUUID(),
  };
}

async function mailBodies(): Promise<string[]> {
  const dir = env().EMAIL_JSON_DIR ?? ".tmp/mail";
  try {
    const names = await readdir(dir);
    return Promise.all(names.map((name) => readFile(join(dir, name), "utf8")));
  } catch {
    return [];
  }
}

describe("staff accounts (PRD §3)", () => {
  const createdEmails: string[] = [];

  afterEach(async () => {
    const lookups = createdEmails.map((email) => hmacEmailLookup(email));
    const users =
      lookups.length === 0
        ? []
        : await migrator.user.findMany({
            where: { emailLookup: { in: lookups } },
            select: { id: true },
          });
    const ids = users.map((user) => user.id);
    if (ids.length > 0) {
      await migrator.passwordResetToken.deleteMany({ where: { userId: { in: ids } } });
      await deleteDirectoryRowsForUserIds(ids);
      await migrator.user.deleteMany({ where: { id: { in: ids } } });
    }
    await migrator.auditLog.deleteMany({ where: { userAgent: USER_AGENT } });
    createdEmails.length = 0;
  });

  it("creates a programme-free account, emails a setup link, and lists them as Amend", async () => {
    const email = `${MARKER}@example.com`;
    createdEmails.push(email);
    const before = (await mailBodies()).length;
    const created = await createStaffAccount(superAdmin(), {
      email,
      firstName: "Ada",
      lastName: "Amend",
      title: "Advisor",
      adminRole: "admin",
      ip: "127.0.0.1",
      userAgent: USER_AGENT,
    });
    expect(created).toEqual({ ok: true, emailed: true });

    const user = await migrator.user.findUnique({
      where: { emailLookup: hmacEmailLookup(email) },
    });
    expect(user?.programRole).toBe("none");
    expect(user?.adminRole).toBe("admin");
    expect(user?.networkId).toBeNull();
    expect(user?.docAffiliationIdEncrypted).toBeNull();
    expect(user?.status).toBe("active");
    const tokens = await migrator.passwordResetToken.findMany({ where: { userId: user!.id } });
    expect(tokens).toHaveLength(1);

    const bodies = await mailBodies();
    expect(bodies.length).toBeGreaterThan(before);
    expect(bodies.some((body) => body.includes("Set up your Amend staff account") && body.includes("/reset-password?token="))).toBe(true);

    const audit = await migrator.auditLog.findFirst({
      where: { userAgent: USER_AGENT, action: "role_assigned", targetUserId: user!.id },
    });
    expect(audit?.metadata).toEqual({ staff: true, admin_role: "admin" });

    const listed = await saveDirectoryPrivacy(
      {
        ...claimsFor("admin")!,
        userId: user!.id,
        programRole: "none",
      },
      {
        listing: true,
        showTitle: true,
        showDocAffiliation: true,
        showEmail: false,
      },
      { ip: "127.0.0.1", userAgent: USER_AGENT },
    );
    expect(listed).toEqual({ ok: true, listed: true });

    const pathways = await listDirectory(
      { ...claimsFor("pathways")!, userId: randomUUID() },
      { q: "Amend" },
    );
    const lead = await listDirectory(
      { ...claimsFor("lead")!, userId: randomUUID() },
      { q: STAFF_ORGANIZATION },
    );
    expect(pathways.ok && pathways.members.some((row) => row.id === user!.id && row.staff && row.networkLabel === "Amend" && row.docLabel === undefined && row.cohortLabels.length === 0)).toBe(true);
    expect(lead.ok && lead.members.some((row) => row.id === user!.id)).toBe(true);

    const cohort = await migrator.network.findFirst({
      where: { programRole: "pathways", archivedAt: null },
      select: { id: true },
    });
    const filtered = await listDirectory(
      { ...claimsFor("pathways")!, userId: randomUUID() },
      { cohort: cohort!.id },
    );
    expect(filtered.ok && filtered.members.some((row) => row.id === user!.id)).toBe(false);

    const pendingSees = await withRls(
      { userId: randomUUID(), programRole: "none", adminRole: "none", status: "pending" },
      (tx) =>
        tx.$queryRaw<{ directory_listing_visible: boolean }[]>`
          SELECT directory_listing_visible(${user!.id}::uuid)
        `,
    );
    expect(pendingSees[0]?.directory_listing_visible).toBe(false);

    const duplicate = await createStaffAccount(superAdmin(), {
      email,
      firstName: "Ada",
      lastName: "Amend",
      adminRole: "moderator",
      ip: "127.0.0.1",
      userAgent: USER_AGENT,
    });
    expect(duplicate).toEqual({ ok: false, error: STAFF_EMAIL_TAKEN });
  });

  it("refuses an Admin and a blank form", async () => {
    await expect(
      createStaffAccount(claimsFor("admin"), {
        email: `${MARKER}-denied@example.com`,
        firstName: "No",
        lastName: "Access",
        adminRole: "admin",
        ip: "127.0.0.1",
        userAgent: USER_AGENT,
      }),
    ).rejects.toThrowError(AUTH_FAILURE_MESSAGE);

    const invalid = await createStaffAccount(superAdmin(), {
      email: "not-an-email",
      firstName: "Ada",
      lastName: "Amend",
      adminRole: "owner",
      ip: "127.0.0.1",
      userAgent: USER_AGENT,
    });
    expect(invalid.ok).toBe(false);
  });
});
