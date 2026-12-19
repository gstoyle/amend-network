import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { writeAudit } from "@/lib/audit/write";
import { sanitizeIp } from "@/lib/auth/credentials";
import { hashPassword } from "@/lib/auth/password";
import { requireRole } from "@/lib/auth/requireRole";
import type { SessionClaims } from "@/lib/auth/types";
import { decryptPii, encryptPii, hmacEmailLookup, normalizeEmail } from "@/lib/crypto/pii";
import { hashToken, randomToken } from "@/lib/crypto/token";
import { withRls } from "@/lib/db/rls";
import { sendLifecycleEmail } from "@/lib/email/transport";
import { publicSiteUrl } from "@/lib/env";

const SETUP_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const VALIDATION_ERROR = "Check the form and try again.";
export const STAFF_EMAIL_TAKEN = "An account with that email already exists.";
export const STAFF_EMAIL_FAILED =
  "The account was created, but the setup email could not be sent. Ask them to use Forgot password on the sign-in page.";
export const STAFF_SETUP_DONE = "This account has already been set up or is no longer active.";

const staffSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1)
    .max(254)
    .regex(/^[^\s@]+@[^\s@]+$/),
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  title: z.string().trim().max(120).optional(),
  adminRole: z.enum(["moderator", "admin", "super_admin"]),
});

export type CreateStaffInput = {
  email: string;
  firstName: string;
  lastName: string;
  title?: string;
  adminRole: string;
  ip: string;
  userAgent: string;
};

export type CreateStaffResult =
  | { ok: true; emailed: boolean }
  | { ok: false; error: string };

function isUniqueViolation(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return /unique|23505/i.test(message);
}

/**
 * Super Admin creates an account with no programme and no DOC affiliation.
 * Access to every programme and cohort comes from the administrative role.
 * PRD v1.1 §3.
 */
export async function createStaffAccount(
  session: SessionClaims | null,
  input: CreateStaffInput,
): Promise<CreateStaffResult> {
  const claims = requireRole(session, { admin: "super_admin" });
  const parsed = staffSchema.safeParse({
    email: input.email,
    firstName: input.firstName,
    lastName: input.lastName,
    title: input.title?.trim() ? input.title : undefined,
    adminRole: input.adminRole,
  });
  if (!parsed.success) {
    return { ok: false, error: VALIDATION_ERROR };
  }

  const email = normalizeEmail(parsed.data.email);
  const userId = randomUUID();
  const token = randomToken();
  const ip = sanitizeIp(input.ip);
  const userAgent = input.userAgent.slice(0, 512);
  let passwordHash: string;
  try {
    passwordHash = await hashPassword(randomToken());
  } catch (error) {
    console.error("staff_account_hash_failed", {
      message: error instanceof Error ? error.message : "unknown",
    });
    return { ok: false, error: VALIDATION_ERROR };
  }

  try {
    await withRls(
      {
        userId: claims.userId,
        programRole: claims.programRole,
        adminRole: claims.adminRole,
        status: claims.status,
      },
      async (tx) => {
        await tx.user.create({
          data: {
            id: userId,
            emailLookup: hmacEmailLookup(email),
            emailEncrypted: encryptPii(email),
            passwordHash,
            firstNameEncrypted: encryptPii(parsed.data.firstName),
            lastNameEncrypted: encryptPii(parsed.data.lastName),
            ...(parsed.data.title ? { titleEncrypted: encryptPii(parsed.data.title) } : {}),
            programRole: "none",
            adminRole: parsed.data.adminRole,
            status: "active",
          },
        });
        await insertSetupToken(tx, userId, token);
        await writeAudit(tx, {
          actorUserId: claims.userId,
          actorRole: claims.adminRole,
          action: "role_assigned",
          entityType: "user",
          entityId: userId,
          targetUserId: userId,
          ip,
          userAgent,
          metadata: { staff: true, admin_role: parsed.data.adminRole },
          severity: "info",
        });
      },
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      return { ok: false, error: STAFF_EMAIL_TAKEN };
    }
    throw error;
  }

  return { ok: true, emailed: await sendSetupEmail(email, parsed.data.firstName, token) };
}

/** Super Admin sends a fresh setup link to a staff account that has never signed in. */
export async function resendStaffSetup(
  session: SessionClaims | null,
  input: { userId: string; ip: string; userAgent: string },
): Promise<CreateStaffResult> {
  const claims = requireRole(session, { admin: "super_admin", mfa: true });
  const userId = z.string().uuid().parse(input.userId);
  const token = randomToken();
  const ip = sanitizeIp(input.ip);
  const userAgent = input.userAgent.slice(0, 512);
  const recipient = await withRls(
    {
      userId: claims.userId,
      programRole: claims.programRole,
      adminRole: claims.adminRole,
      status: claims.status,
    },
    async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: {
          adminRole: true,
          status: true,
          lastLoginAt: true,
          emailEncrypted: true,
          firstNameEncrypted: true,
        },
      });
      if (!user || user.adminRole === "none" || user.status !== "active" || user.lastLoginAt) {
        return null;
      }
      await insertSetupToken(tx, userId, token);
      await writeAudit(tx, {
        actorUserId: claims.userId,
        actorRole: claims.adminRole,
        action: "password_reset_requested",
        entityType: "user",
        entityId: userId,
        targetUserId: userId,
        ip,
        userAgent,
        metadata: { staff_setup: true },
        severity: "info",
      });
      return {
        email: decryptPii(user.emailEncrypted),
        firstName: user.firstNameEncrypted ? decryptPii(user.firstNameEncrypted) : "",
      };
    },
  );
  if (!recipient) {
    return { ok: false, error: STAFF_SETUP_DONE };
  }
  return { ok: true, emailed: await sendSetupEmail(recipient.email, recipient.firstName, token) };
}

async function insertSetupToken(
  tx: Prisma.TransactionClient,
  userId: string,
  token: string,
): Promise<void> {
  // Raw insert: Prisma's RETURNING also has to pass the SELECT policy,
  // which only lets the token's own user read it.
  await tx.$executeRaw`
    INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at)
    VALUES (
      ${randomUUID()}::uuid,
      ${userId}::uuid,
      ${Buffer.from(hashToken(token))},
      ${new Date(Date.now() + SETUP_TTL_MS)}
    )
  `;
}

async function sendSetupEmail(email: string, firstName: string, token: string): Promise<boolean> {
  try {
    await sendLifecycleEmail({
      kind: "staff_setup",
      to: email,
      vars: { firstName, link: `${publicSiteUrl()}/reset-password?token=${token}` },
    });
    return true;
  } catch (error) {
    console.error("staff_account_email_failed", {
      message: error instanceof Error ? error.message : "unknown",
    });
    return false;
  }
}
