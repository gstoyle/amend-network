import { z } from "zod";
import { writeAudit } from "@/lib/audit/write";
import { sanitizeIp } from "@/lib/auth/credentials";
import { requireRole } from "@/lib/auth/requireRole";
import type { AdminRole, SessionClaims, UserStatus } from "@/lib/auth/types";
import { decryptPii } from "@/lib/crypto/pii";
import { withRls } from "@/lib/db/rls";
import { isProgramNetworkRole } from "@/lib/db/program-labels";

const MANAGER_ROLES = ["admin", "super_admin"] as const;
const STAFF_ROLES = ["moderator", "admin", "super_admin"] as const;

export const ROSTER_NOT_AVAILABLE = "This account can't be changed from here.";
export const ROSTER_SELF = "You can't change your own access.";
export const ROSTER_STAFF_NEEDS_ROLE =
  "A staff account needs an administrative role. Revoke access instead.";

export type RosterStatus = "invited" | "current" | "pending" | "revoked";
export type StaffRole = (typeof STAFF_ROLES)[number];

export type RosterCohort = {
  id: string;
  name: string;
  programRole: "pathways" | "lead";
  primary: boolean;
};

export type MemberRosterItem = {
  kind: "account" | "invitation";
  id: string;
  name: string;
  email: string;
  status: RosterStatus;
  adminRole: AdminRole;
  cohorts: RosterCohort[];
  self: boolean;
};

export type StaffRosterItem = {
  id: string;
  name: string;
  email: string;
  status: Exclude<RosterStatus, "pending">;
  adminRole: StaffRole;
  programmeMember: boolean;
  self: boolean;
};

export type RosterWriteOptions = {
  ip: string;
  userAgent: string;
  clientAdminRole?: unknown;
  clientMfaSatisfied?: unknown;
};

export type RosterResult = { ok: true } | { ok: false; error: string };

type ClientClaims = Pick<RosterWriteOptions, "clientAdminRole" | "clientMfaSatisfied">;

function authorize(
  session: SessionClaims | null,
  admin: AdminRole[],
  options: ClientClaims,
): SessionClaims {
  return requireRole(session, {
    admin,
    mfa: true,
    clientAdminRole: options.clientAdminRole,
    clientMfaSatisfied: options.clientMfaSatisfied,
  });
}

function rlsSession(session: SessionClaims) {
  return {
    userId: session.userId,
    programRole: session.programRole,
    adminRole: session.adminRole,
    status: session.status,
  };
}

function displayName(first: Uint8Array | null, last: Uint8Array | null): string {
  const name = [first, last]
    .map((value) => (value ? decryptPii(value).trim() : ""))
    .filter(Boolean)
    .join(" ");
  return name || "Member";
}

function accountStatus(status: UserStatus): RosterStatus | null {
  switch (status) {
    case "active":
      return "current";
    case "pending":
      return "pending";
    case "deactivated":
      return "revoked";
    case "denied":
      return null;
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}

function isStaffRole(role: AdminRole): role is StaffRole {
  return role !== "none";
}

function byName<T extends { name: string }>(a: T, b: T): number {
  return a.name.localeCompare(b.name);
}

/**
 * Everyone in a programme: accounts (current, pending, revoked) plus
 * outstanding invitations. Denied registrations stay on the pending screen's
 * history and are not listed. PRD v1.1 §3.
 */
export async function listMemberRoster(
  session: SessionClaims | null,
  options: ClientClaims = {},
): Promise<MemberRosterItem[]> {
  const authorized = authorize(session, [...MANAGER_ROLES], options);
  return withRls(rlsSession(authorized), async (tx) => {
    const [users, invitations] = await Promise.all([
      tx.user.findMany({
        where: {
          status: { in: ["active", "pending", "deactivated"] },
          OR: [
            { programRole: { in: ["pathways", "lead"] } },
            { programRole: "none", adminRole: "none" },
          ],
        },
        select: {
          id: true,
          status: true,
          adminRole: true,
          networkId: true,
          emailEncrypted: true,
          firstNameEncrypted: true,
          lastNameEncrypted: true,
          networkMemberships: {
            select: { network: { select: { id: true, name: true, programRole: true } } },
          },
        },
      }),
      tx.invitation.findMany({
        where: { status: "pending" },
        select: {
          id: true,
          emailEncrypted: true,
          firstNameEncrypted: true,
          lastNameEncrypted: true,
          network: { select: { id: true, name: true, programRole: true } },
        },
      }),
    ]);

    const accounts = users.flatMap((user): MemberRosterItem[] => {
      const status = accountStatus(user.status);
      if (!status) {
        return [];
      }
      const cohorts = user.networkMemberships
        .flatMap(({ network }): RosterCohort[] =>
          isProgramNetworkRole(network.programRole)
            ? [
                {
                  id: network.id,
                  name: network.name,
                  programRole: network.programRole,
                  primary: network.id === user.networkId,
                },
              ]
            : [],
        )
        .sort((a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name));
      return [
        {
          kind: "account",
          id: user.id,
          name: displayName(user.firstNameEncrypted, user.lastNameEncrypted),
          email: decryptPii(user.emailEncrypted),
          status,
          adminRole: user.adminRole,
          cohorts,
          self: user.id === authorized.userId,
        },
      ];
    });

    const invited = invitations.map(
      (invitation): MemberRosterItem => ({
        kind: "invitation",
        id: invitation.id,
        name: displayName(invitation.firstNameEncrypted, invitation.lastNameEncrypted),
        email: decryptPii(invitation.emailEncrypted),
        status: "invited",
        adminRole: "none",
        cohorts: isProgramNetworkRole(invitation.network.programRole)
          ? [
              {
                id: invitation.network.id,
                name: invitation.network.name,
                programRole: invitation.network.programRole,
                primary: true,
              },
            ]
          : [],
        self: false,
      }),
    );

    return [...accounts, ...invited].sort(byName);
  });
}

/** Everyone with an administrative role. Super Admin only. PRD v1.1 §3. */
export async function listStaffRoster(
  session: SessionClaims | null,
  options: ClientClaims = {},
): Promise<StaffRosterItem[]> {
  const authorized = authorize(session, ["super_admin"], options);
  return withRls(rlsSession(authorized), async (tx) => {
    const users = await tx.user.findMany({
      where: {
        adminRole: { not: "none" },
        status: { in: ["active", "deactivated"] },
      },
      select: {
        id: true,
        status: true,
        adminRole: true,
        programRole: true,
        lastLoginAt: true,
        emailEncrypted: true,
        firstNameEncrypted: true,
        lastNameEncrypted: true,
      },
    });
    return users
      .flatMap((user): StaffRosterItem[] => {
        if (!isStaffRole(user.adminRole)) {
          return [];
        }
        return [
          {
            id: user.id,
            name: displayName(user.firstNameEncrypted, user.lastNameEncrypted),
            email: decryptPii(user.emailEncrypted),
            status:
              user.status === "deactivated" ? "revoked" : user.lastLoginAt ? "current" : "invited",
            adminRole: user.adminRole,
            programmeMember: user.programRole !== "none",
            self: user.id === authorized.userId,
          },
        ];
      })
      .sort(byName);
  });
}

/**
 * Revoke (deactivate) or restore an account. Data is retained; retention
 * counts from the latest account_deactivated row. Admins manage programme
 * members; staff accounts need a Super Admin.
 */
export async function setAccountActive(
  session: SessionClaims | null,
  input: RosterWriteOptions & { userId: string; active: boolean },
): Promise<RosterResult> {
  const authorized = authorize(session, [...MANAGER_ROLES], input);
  const userId = z.string().uuid().parse(input.userId);
  if (userId === authorized.userId) {
    return { ok: false, error: ROSTER_SELF };
  }
  const from: UserStatus = input.active ? "deactivated" : "active";
  return withRls(rlsSession(authorized), async (tx) => {
    const target = await tx.user.findUnique({
      where: { id: userId },
      select: { status: true, adminRole: true },
    });
    if (
      !target ||
      target.status !== from ||
      (target.adminRole !== "none" && authorized.adminRole !== "super_admin")
    ) {
      return { ok: false, error: ROSTER_NOT_AVAILABLE };
    }
    const [changed] = await tx.$queryRaw<{ changed: boolean }[]>`
      SELECT admin_set_user_active(${userId}::uuid, ${input.active}) AS changed
    `;
    if (!changed?.changed) {
      return { ok: false, error: ROSTER_NOT_AVAILABLE };
    }
    await writeAudit(tx, {
      actorUserId: authorized.userId,
      actorRole: authorized.adminRole,
      action: input.active ? "account_reactivated" : "account_deactivated",
      entityType: "user",
      entityId: userId,
      targetUserId: userId,
      ip: sanitizeIp(input.ip),
      userAgent: input.userAgent.slice(0, 512),
      severity: input.active ? "info" : "warning",
    });
    return { ok: true };
  });
}

const adminRoleSchema = z.enum(["none", ...STAFF_ROLES]);

/** Super Admin assigns administrative roles; Admins cannot. PRD v1.1 §3. */
export async function changeAdminRole(
  session: SessionClaims | null,
  input: RosterWriteOptions & { userId: string; adminRole: string },
): Promise<RosterResult> {
  const authorized = authorize(session, ["super_admin"], input);
  const userId = z.string().uuid().parse(input.userId);
  const parsedRole = adminRoleSchema.safeParse(input.adminRole);
  if (!parsedRole.success) {
    return { ok: false, error: ROSTER_NOT_AVAILABLE };
  }
  if (userId === authorized.userId) {
    return { ok: false, error: ROSTER_SELF };
  }
  const adminRole = parsedRole.data;
  return withRls(rlsSession(authorized), async (tx) => {
    const target = await tx.user.findUnique({
      where: { id: userId },
      select: { status: true, adminRole: true, programRole: true },
    });
    if (!target || target.status !== "active") {
      return { ok: false, error: ROSTER_NOT_AVAILABLE };
    }
    if (target.programRole === "none" && adminRole === "none") {
      return { ok: false, error: ROSTER_STAFF_NEEDS_ROLE };
    }
    if (target.adminRole === adminRole) {
      return { ok: true };
    }
    const [changed] = await tx.$queryRaw<{ changed: boolean }[]>`
      SELECT admin_set_user_admin_role(${userId}::uuid, ${adminRole}) AS changed
    `;
    if (!changed?.changed) {
      return { ok: false, error: ROSTER_NOT_AVAILABLE };
    }
    await writeAudit(tx, {
      actorUserId: authorized.userId,
      actorRole: authorized.adminRole,
      action: "role_changed",
      entityType: "user",
      entityId: userId,
      targetUserId: userId,
      ip: sanitizeIp(input.ip),
      userAgent: input.userAgent.slice(0, 512),
      metadata: { admin_role: adminRole, previous_admin_role: target.adminRole },
      severity: "security",
    });
    return { ok: true };
  });
}
