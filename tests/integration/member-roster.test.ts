import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { AUTH_FAILURE_MESSAGE } from "@/lib/auth/errors";
import type { SessionClaims } from "@/lib/auth/types";
import { addCohortMemberById } from "@/lib/cohorts/manage";
import { migrator } from "@/lib/db/migrator";
import { withRls } from "@/lib/db/rls";
import {
  ROSTER_NOT_AVAILABLE,
  ROSTER_SELF,
  ROSTER_STAFF_NEEDS_ROLE,
  changeAdminRole,
  listMemberRoster,
  listStaffRoster,
  setAccountActive,
} from "@/lib/registration/roster";
import { STAFF_SETUP_DONE, resendStaffSetup } from "@/lib/registration/staff-account";
import {
  cleanupCohortFixtures,
  createCohort,
  createCohortMember,
  newCohortFixtures,
} from "@/tests/helpers/cohort-fixtures";
import { claimsFor } from "@/tests/helpers/prd-matrix";

/** PRD v1.1 §3: member and staff rosters, deactivation retains data. */
const fixtures = newCohortFixtures("member-roster");
const USER_AGENT = `vitest-${fixtures.marker}`;
const write = { ip: "127.0.0.1", userAgent: USER_AGENT };

function admin(): SessionClaims {
  return { ...claimsFor("admin")!, userId: randomUUID(), mfaEnabled: true, mfaSatisfied: true };
}

function superAdmin(): SessionClaims {
  return { ...claimsFor("super_admin")!, userId: randomUUID(), mfaEnabled: true, mfaSatisfied: true };
}

let primary = "";
let extra = "";
let memberId = "";
let pendingId = "";
let moderatorMemberId = "";
let staffId = "";

describe("member and staff rosters (PRD §3)", () => {
  beforeAll(async () => {
    primary = await createCohort(fixtures, { label: "primary", programRole: "pathways" });
    extra = await createCohort(fixtures, { label: "extra", programRole: "lead" });
    memberId = await createCohortMember(fixtures, {
      label: "member",
      programRole: "pathways",
      primaryCohortId: primary,
    });
    pendingId = await createCohortMember(fixtures, {
      label: "pending",
      programRole: "none",
      primaryCohortId: primary,
      status: "pending",
    });
    moderatorMemberId = await createCohortMember(fixtures, {
      label: "moderator",
      programRole: "pathways",
      primaryCohortId: primary,
      adminRole: "moderator",
    });
    staffId = await createCohortMember(fixtures, {
      label: "staff",
      programRole: "none",
      primaryCohortId: null,
      adminRole: "admin",
    });
  });

  afterEach(async () => {
    await migrator.auditLog.deleteMany({ where: { userAgent: USER_AGENT } });
  });

  afterAll(async () => {
    await migrator.session.deleteMany({ where: { userId: { in: fixtures.userIds } } });
    await migrator.passwordResetToken.deleteMany({ where: { userId: { in: fixtures.userIds } } });
    await cleanupCohortFixtures(fixtures);
  });

  it("lists members with status and cohorts, and leaves staff-only accounts off", async () => {
    const roster = await listMemberRoster(admin());
    const mine = roster.filter((row) => row.email.includes(fixtures.marker));
    const byId = new Map(mine.map((row) => [row.id, row]));
    expect(byId.get(memberId)).toMatchObject({
      kind: "account",
      status: "current",
      cohorts: [{ id: primary, primary: true, programRole: "pathways" }],
    });
    expect(byId.get(pendingId)?.status).toBe("pending");
    expect(byId.get(moderatorMemberId)?.adminRole).toBe("moderator");
    expect(byId.has(staffId)).toBe(false);
    await expect(listMemberRoster(claimsFor("pathways"))).rejects.toThrowError(AUTH_FAILURE_MESSAGE);
  });

  it("revokes and restores a member, keeping the account and writing audit rows", async () => {
    expect(await setAccountActive(admin(), { userId: memberId, active: false, ...write })).toEqual({ ok: true });
    expect((await migrator.user.findUnique({ where: { id: memberId } }))?.status).toBe("deactivated");
    const roster = await listMemberRoster(admin());
    expect(roster.find((row) => row.id === memberId)?.status).toBe("revoked");

    expect(await setAccountActive(admin(), { userId: memberId, active: false, ...write })).toEqual({
      ok: false,
      error: ROSTER_NOT_AVAILABLE,
    });
    expect(await setAccountActive(admin(), { userId: memberId, active: true, ...write })).toEqual({ ok: true });
    expect((await migrator.user.findUnique({ where: { id: memberId } }))?.status).toBe("active");

    const rows = await migrator.auditLog.findMany({
      where: { userAgent: USER_AGENT },
      orderBy: { createdAt: "asc" },
    });
    expect(rows.map((row) => [row.action, row.targetUserId])).toEqual([
      ["account_deactivated", memberId],
      ["account_reactivated", memberId],
    ]);
  });

  it("adds another programme's cohort to a member", async () => {
    await addCohortMemberById(admin(), { userId: memberId, cohortId: extra, ...write });
    const roster = await listMemberRoster(admin());
    expect(roster.find((row) => row.id === memberId)?.cohorts).toEqual([
      expect.objectContaining({ id: primary, primary: true }),
      expect.objectContaining({ id: extra, primary: false, programRole: "lead" }),
    ]);
  });

  it("leaves staff access to a Super Admin", async () => {
    expect(
      await setAccountActive(admin(), { userId: moderatorMemberId, active: false, ...write }),
    ).toEqual({ ok: false, error: ROSTER_NOT_AVAILABLE });
    await expect(
      changeAdminRole(admin(), { userId: moderatorMemberId, adminRole: "admin", ...write }),
    ).rejects.toThrowError(AUTH_FAILURE_MESSAGE);

    const self = superAdmin();
    expect(await setAccountActive(self, { userId: self.userId, active: false, ...write })).toEqual({
      ok: false,
      error: ROSTER_SELF,
    });
    expect(
      await changeAdminRole(superAdmin(), { userId: staffId, adminRole: "none", ...write }),
    ).toEqual({ ok: false, error: ROSTER_STAFF_NEEDS_ROLE });
    expect(
      await changeAdminRole(superAdmin(), { userId: moderatorMemberId, adminRole: "admin", ...write }),
    ).toEqual({ ok: true });
    expect((await migrator.user.findUnique({ where: { id: moderatorMemberId } }))?.adminRole).toBe("admin");
    const audit = await migrator.auditLog.findFirst({
      where: { userAgent: USER_AGENT, action: "role_changed" },
    });
    expect(audit?.metadata).toEqual({ admin_role: "admin", previous_admin_role: "moderator" });
  });

  it("refuses an Admin who goes around the app to edit accounts or change roles", async () => {
    const actor = admin();
    const gucs = {
      userId: actor.userId,
      programRole: actor.programRole,
      adminRole: actor.adminRole,
      status: actor.status,
    };
    const result = await withRls(gucs, async (tx) => {
      const direct = await tx.user.updateMany({
        where: { id: memberId },
        data: { adminRole: "super_admin", status: "denied" },
      });
      const [role] = await tx.$queryRaw<{ changed: boolean }[]>`
        SELECT admin_set_user_admin_role(${memberId}::uuid, 'super_admin') AS changed
      `;
      const [staff] = await tx.$queryRaw<{ changed: boolean }[]>`
        SELECT admin_set_user_active(${staffId}::uuid, false) AS changed
      `;
      return { direct: direct.count, role: role?.changed, staff: staff?.changed };
    });
    expect(result).toEqual({ direct: 0, role: false, staff: false });
    const member = await migrator.user.findUnique({ where: { id: memberId } });
    expect(member).toMatchObject({ adminRole: "none", status: "active" });
  });

  it("shows staff as invited until they first sign in, and resends the setup email", async () => {
    const before = await listStaffRoster(superAdmin());
    expect(before.find((row) => row.id === staffId)).toMatchObject({
      status: "invited",
      adminRole: "admin",
      programmeMember: false,
    });
    expect(await resendStaffSetup(superAdmin(), { userId: staffId, ...write })).toEqual({
      ok: true,
      emailed: true,
    });
    await expect(listStaffRoster(admin())).rejects.toThrowError(AUTH_FAILURE_MESSAGE);

    await migrator.session.create({
      data: {
        userId: staffId,
        tokenHash: Buffer.from(randomUUID()),
        userAgent: USER_AGENT,
        ip: "127.0.0.1",
        lastSeenAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    const after = await listStaffRoster(superAdmin());
    expect(after.find((row) => row.id === staffId)?.status).toBe("current");
    expect(await resendStaffSetup(superAdmin(), { userId: staffId, ...write })).toEqual({
      ok: false,
      error: STAFF_SETUP_DONE,
    });
  });
});
