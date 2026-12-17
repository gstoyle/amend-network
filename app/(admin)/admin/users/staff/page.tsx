import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { PageHeader } from "@/components/page-header";
import {
  StaffAccountForm,
  type StaffAccountFormState,
} from "@/components/staff-account-form";
import { clientIpFromHeaders } from "@/lib/auth/credentials";
import { AuthDeniedError, requireRole } from "@/lib/auth/requireRole";
import { loadSession } from "@/lib/auth/session";
import {
  STAFF_EMAIL_FAILED,
  createStaffAccount,
} from "@/lib/registration/staff-account";

async function loadClaims() {
  const session = await auth();
  return session?.sessionId ? await loadSession(session.sessionId) : null;
}

async function createAction(
  _prev: StaffAccountFormState,
  formData: FormData,
): Promise<StaffAccountFormState> {
  "use server";
  const requestHeaders = await headers();
  try {
    const result = await createStaffAccount(await loadClaims(), {
      email: String(formData.get("email") ?? ""),
      firstName: String(formData.get("firstName") ?? ""),
      lastName: String(formData.get("lastName") ?? ""),
      title: String(formData.get("title") ?? ""),
      adminRole: String(formData.get("adminRole") ?? ""),
      ip: clientIpFromHeaders(requestHeaders),
      userAgent: requestHeaders.get("user-agent") ?? "unknown",
    });
    if (!result.ok) {
      return { error: result.error };
    }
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

export default async function StaffAccountsPage() {
  const claims = await loadClaims();
  try {
    requireRole(claims, { admin: "super_admin" });
  } catch (error) {
    if (error instanceof AuthDeniedError) {
      redirect("/login");
    }
    throw error;
  }

  return (
    <div className="flex flex-col gap-6 lg:gap-8">
      <PageHeader
        description="Create an Amend account that can work across every programme and cohort, with no DOC affiliation."
        eyebrow="Users"
        title="Staff accounts"
      />
      <StaffAccountForm action={createAction} />
    </div>
  );
}
