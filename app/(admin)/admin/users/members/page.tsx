import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { auth } from "@/auth";
import { PageHeader } from "@/components/page-header";
import { MemberRoster, type RosterFormState } from "@/components/roster";
import { clientIpFromHeaders } from "@/lib/auth/credentials";
import { AuthDeniedError, requireRole } from "@/lib/auth/requireRole";
import { loadSession } from "@/lib/auth/session";
import {
  addCohortMemberById,
  cohortErrorMessage,
  listCohortsForAdmin,
  removeCohortMember,
} from "@/lib/cohorts/manage";
import { INVITE_RESEND_FAILED_COPY, resendInvite, revokeInvite } from "@/lib/registration/invite";
import { ROSTER_NOT_AVAILABLE, listMemberRoster, setAccountActive } from "@/lib/registration/roster";

const PATH = "/admin/users/members";

async function loadClaims() {
  const session = await auth();
  return session?.sessionId ? await loadSession(session.sessionId) : null;
}

async function requestContext() {
  const requestHeaders = await headers();
  return {
    ip: clientIpFromHeaders(requestHeaders),
    userAgent: requestHeaders.get("user-agent") ?? "unknown",
  };
}

function failure(error: unknown): RosterFormState {
  if (error instanceof AuthDeniedError) {
    redirect("/login");
  }
  if (error instanceof z.ZodError) {
    return { error: ROSTER_NOT_AVAILABLE };
  }
  const message = cohortErrorMessage(error);
  if (message) {
    return { error: message };
  }
  throw error;
}

async function setAccessAction(_prev: RosterFormState, formData: FormData): Promise<RosterFormState> {
  "use server";
  let result;
  try {
    result = await setAccountActive(await loadClaims(), {
      userId: String(formData.get("userId") ?? ""),
      active: formData.get("active") === "true",
      ...(await requestContext()),
    });
  } catch (error) {
    return failure(error);
  }
  revalidatePath(PATH);
  return result.ok ? {} : { error: result.error };
}

function resendErrorCopy(code: string): string {
  switch (code) {
    case "not_pending":
      return "This invitation is no longer pending.";
    case "email_already_a_user":
      return "This person already has an account.";
    default:
      return "The invitation could not be resent.";
  }
}

async function resendInviteAction(_prev: RosterFormState, formData: FormData): Promise<RosterFormState> {
  "use server";
  let result;
  try {
    result = await resendInvite(await loadClaims(), {
      invitationId: String(formData.get("invitationId") ?? ""),
      ...(await requestContext()),
    });
  } catch (error) {
    if (error instanceof AuthDeniedError || error instanceof z.ZodError) {
      return failure(error);
    }
    console.error("Invitation resend failed:", error instanceof Error ? error.message : "unknown error");
    return { error: INVITE_RESEND_FAILED_COPY };
  }
  revalidatePath(PATH);
  return result.ok ? { message: "New invitation link sent." } : { error: resendErrorCopy(result.error) };
}

async function revokeInviteAction(_prev: RosterFormState, formData: FormData): Promise<RosterFormState> {
  "use server";
  let result;
  try {
    result = await revokeInvite(await loadClaims(), {
      invitationId: String(formData.get("invitationId") ?? ""),
      ...(await requestContext()),
    });
  } catch (error) {
    return failure(error);
  }
  revalidatePath(PATH);
  return result.ok ? {} : { error: result.error };
}

async function addCohortAction(_prev: RosterFormState, formData: FormData): Promise<RosterFormState> {
  "use server";
  try {
    await addCohortMemberById(await loadClaims(), {
      userId: String(formData.get("userId") ?? ""),
      cohortId: String(formData.get("cohortId") ?? ""),
      ...(await requestContext()),
    });
  } catch (error) {
    return failure(error);
  }
  revalidatePath(PATH);
  return {};
}

async function removeCohortAction(_prev: RosterFormState, formData: FormData): Promise<RosterFormState> {
  "use server";
  try {
    await removeCohortMember(await loadClaims(), {
      userId: String(formData.get("userId") ?? ""),
      cohortId: String(formData.get("cohortId") ?? ""),
      ...(await requestContext()),
    });
  } catch (error) {
    return failure(error);
  }
  revalidatePath(PATH);
  return {};
}

export default async function MembersPage() {
  const claims = await loadClaims();
  let authorized;
  let members;
  let cohorts;
  try {
    authorized = requireRole(claims, { admin: ["admin", "super_admin"], mfa: true });
    [members, cohorts] = await Promise.all([listMemberRoster(claims), listCohortsForAdmin(claims)]);
  } catch (error) {
    if (error instanceof AuthDeniedError) {
      redirect("/login");
    }
    throw error;
  }

  return (
    <div className="flex flex-col gap-6 lg:gap-8">
      <PageHeader
        description="Everyone in a programme, with their status and cohorts. Revoking membership signs them out and keeps their history; you can restore it later. Expired and revoked invitations stay on the Invite page."
        eyebrow="Member administration"
        title="Members"
      />
      <MemberRoster
        actions={{
          setAccess: setAccessAction,
          resendInvite: resendInviteAction,
          revokeInvite: revokeInviteAction,
          addCohort: addCohortAction,
          removeCohort: removeCohortAction,
        }}
        canManageStaff={authorized.adminRole === "super_admin"}
        cohorts={cohorts
          .filter((cohort) => !cohort.archived)
          .map(({ id, name, programRole }) => ({ id, name, programRole }))}
        members={members}
      />
    </div>
  );
}
