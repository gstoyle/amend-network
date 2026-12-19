import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { auth } from "@/auth";
import { PageHeader } from "@/components/page-header";
import { StaffRoster, type RosterFormState } from "@/components/roster";
import {
  StaffAccountForm,
  type StaffAccountFormState,
} from "@/components/staff-account-form";
import { clientIpFromHeaders } from "@/lib/auth/credentials";
import { AuthDeniedError, requireRole } from "@/lib/auth/requireRole";
import { loadSession } from "@/lib/auth/session";
import {
  ROSTER_NOT_AVAILABLE,
  changeAdminRole,
  listStaffRoster,
  setAccountActive,
  type RosterResult,
} from "@/lib/registration/roster";
import {
  STAFF_EMAIL_FAILED,
  createStaffAccount,
  resendStaffSetup,
} from "@/lib/registration/staff-account";

const PATH = "/admin/users/staff";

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

async function createAction(
  _prev: StaffAccountFormState,
  formData: FormData,
): Promise<StaffAccountFormState> {
  "use server";
  try {
    const result = await createStaffAccount(await loadClaims(), {
      email: String(formData.get("email") ?? ""),
      firstName: String(formData.get("firstName") ?? ""),
      lastName: String(formData.get("lastName") ?? ""),
      title: String(formData.get("title") ?? ""),
      adminRole: String(formData.get("adminRole") ?? ""),
      ...(await requestContext()),
    });
    if (!result.ok) {
      return { error: result.error };
    }
    revalidatePath(PATH);
    if (!result.emailed) {
      return { message: STAFF_EMAIL_FAILED };
    }
    return {
      message: "Staff account created. They have 7 days to set a password from the email.",
    };
  } catch (error) {
    if (error instanceof AuthDeniedError) {
      redirect("/login");
    }
    throw error;
  }
}

async function runRosterWrite(
  write: () => Promise<RosterResult>,
  message?: string,
): Promise<RosterFormState> {
  let result;
  try {
    result = await write();
  } catch (error) {
    if (error instanceof AuthDeniedError) {
      redirect("/login");
    }
    if (error instanceof z.ZodError) {
      return { error: ROSTER_NOT_AVAILABLE };
    }
    throw error;
  }
  revalidatePath(PATH);
  if (!result.ok) {
    return { error: result.error };
  }
  return message ? { message } : {};
}

async function setAccessAction(_prev: RosterFormState, formData: FormData): Promise<RosterFormState> {
  "use server";
  const claims = await loadClaims();
  const context = await requestContext();
  return runRosterWrite(() =>
    setAccountActive(claims, {
      userId: String(formData.get("userId") ?? ""),
      active: formData.get("active") === "true",
      ...context,
    }),
  );
}

async function changeRoleAction(_prev: RosterFormState, formData: FormData): Promise<RosterFormState> {
  "use server";
  const claims = await loadClaims();
  const context = await requestContext();
  return runRosterWrite(
    () =>
      changeAdminRole(claims, {
        userId: String(formData.get("userId") ?? ""),
        adminRole: String(formData.get("adminRole") ?? ""),
        ...context,
      }),
    "Access level saved.",
  );
}

async function resendSetupAction(_prev: RosterFormState, formData: FormData): Promise<RosterFormState> {
  "use server";
  const claims = await loadClaims();
  const context = await requestContext();
  let emailed = true;
  const state = await runRosterWrite(async () => {
    const result = await resendStaffSetup(claims, {
      userId: String(formData.get("userId") ?? ""),
      ...context,
    });
    if (result.ok) {
      emailed = result.emailed;
      return { ok: true };
    }
    return result;
  }, "New setup email sent.");
  return state.message && !emailed
    ? { error: "The setup email could not be sent. Try again." }
    : state;
}

export default async function StaffAccountsPage() {
  const claims = await loadClaims();
  let staff;
  try {
    requireRole(claims, { admin: "super_admin", mfa: true });
    staff = await listStaffRoster(claims);
  } catch (error) {
    if (error instanceof AuthDeniedError) {
      redirect("/login");
    }
    throw error;
  }

  return (
    <div className="flex flex-col gap-6 lg:gap-8">
      <PageHeader
        description="Create an Amend account that can work across every programme and cohort, with no DOC affiliation, and manage everyone with a staff role."
        eyebrow="Users"
        title="Staff accounts"
      />
      <StaffAccountForm action={createAction} />
      <StaffRoster
        actions={{
          setAccess: setAccessAction,
          resendSetup: resendSetupAction,
          changeRole: changeRoleAction,
        }}
        staff={staff}
      />
    </div>
  );
}
