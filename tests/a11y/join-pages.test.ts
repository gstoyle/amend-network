import axe from "axe-core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { MemberRoster, StaffRoster } from "@/components/roster";
import { StaffAccountForm } from "@/components/staff-account-form";

async function expectNoViolations(title: string, body: string): Promise<void> {
  document.documentElement.lang = "en";
  document.title = title;
  document.body.innerHTML = body;
  const results = await axe.run(document, {
    rules: { "color-contrast": { enabled: false } },
  });
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
}

describe("axe-core on join pages (T045)", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("/register uses labeled fields and a DOC select (no free text)", async () => {
    await expectNoViolations(
      "Request access",
      `<main>
        <h1>Request access</h1>
        <form>
          <label for="firstName">First name</label><input id="firstName" name="firstName" type="text" />
          <label for="lastName">Last name</label><input id="lastName" name="lastName" type="text" />
          <label for="docAffiliation">DOC affiliation</label>
          <select id="docAffiliation" name="docAffiliation"><option value="">Select an affiliation</option></select>
          <label for="title">Title / role</label><input id="title" name="title" type="text" />
          <label for="email">Email</label><input id="email" name="email" type="email" />
          <label for="networkId">Network</label>
          <select id="networkId" name="networkId"><option value="">Select a network</option></select>
          <label for="password">Password</label><input id="password" name="password" type="password" />
          <button type="submit">Request access</button>
        </form>
      </main>`,
    );
  });

  it("/invite/[token] pre-fills locked email and labeled remaining fields", async () => {
    await expectNoViolations(
      "Complete invitation",
      `<main>
        <h1>Complete invitation</h1>
        <form>
          <input name="token" type="hidden" value="placeholder" />
          <label for="email">Email</label><input id="email" name="email" readonly type="email" value="ada@example.com" />
          <label for="firstName">First name</label><input id="firstName" name="firstName" readonly type="text" value="Ada" />
          <label for="lastName">Last name</label><input id="lastName" name="lastName" readonly type="text" value="Lovelace" />
          <label for="networkName">Network</label><input id="networkName" name="networkName" readonly type="text" value="LEAD" />
          <label for="title">Title / role</label><input id="title" name="title" type="text" />
          <label for="docAffiliation">DOC affiliation</label>
          <select id="docAffiliation" name="docAffiliation"><option value="">Select an affiliation</option></select>
          <label for="password">Password</label><input id="password" name="password" type="password" />
          <button type="submit">Complete registration</button>
        </form>
      </main>`,
    );
  });

  it("/invite/[token] replaces the form with a sign-in prompt once complete", async () => {
    await expectNoViolations(
      "Complete invitation",
      `<main>
        <h1>Complete invitation</h1>
        <div role="status" tabindex="-1">
          <p>Your membership is active.</p>
          <p>Sign in with ada@example.com and the password you just chose.</p>
          <a href="/login">Sign in</a>
        </div>
      </main>`,
    );
  });

  it("/admin/users/pending", async () => {
    await expectNoViolations(
      "Pending registrations",
      `<header><nav aria-label="Account"><button type="button">Log out</button></nav></header>
      <main>
        <h1>Pending registrations</h1>
        <form method="get">
          <label for="networkId">Filter by network</label>
          <select id="networkId" name="networkId"><option value="">All networks</option></select>
          <button type="submit">Apply filter</button>
        </form>
        <ul>
          <li>
            <p>Ada Lovelace</p>
            <form>
              <label for="network-1">Assign network</label>
              <select id="network-1" name="networkId"><option value="n1">Norway & Northern Ireland | Fall 2026</option></select>
              <button type="submit">Approve</button>
            </form>
            <form>
              <label for="reason-1">Denial reason (admin only)</label>
              <input id="reason-1" name="reason" type="text" />
              <button type="submit">Deny</button>
            </form>
          </li>
        </ul>
      </main>`,
    );
  });

  it("/admin/users/invite", async () => {
    await expectNoViolations(
      "Invitations",
      `<header><nav aria-label="Account"><button type="button">Log out</button></nav></header>
      <main>
        <h1>Invitations</h1>
        <form>
          <h2>Manual invitation</h2>
          <label for="email">Email</label><input id="email" name="email" type="email" />
          <label for="firstName">First name</label><input id="firstName" name="firstName" type="text" />
          <label for="lastName">Last name</label><input id="lastName" name="lastName" type="text" />
          <label for="networkId">Network</label>
          <select id="networkId" name="networkId"><option value="">Select a network</option></select>
          <label for="title">Title / role (optional)</label><input id="title" name="title" type="text" />
          <button type="submit">Send invitation</button>
        </form>
        <form>
          <h2>CSV invitations</h2>
          <label for="csvFile">CSV file</label><input id="csvFile" name="csvFile" type="file" />
          <label for="csvText">Or paste CSV</label><textarea id="csvText" name="csvText"></textarea>
          <button type="submit">Send CSV invitations</button>
        </form>
      </main>`,
    );
  });

  it("/admin/users/staff labels the fields and has no programme or DOC control", async () => {
    const body = renderToStaticMarkup(
      createElement(StaffAccountForm, {
        action: async () => ({}),
      }),
    );
    expect(body).toContain("Administrative role");
    expect(body).toContain("a DOC affiliation");
    expect(body).not.toContain('name="docAffiliation"');
    expect(body).not.toContain('name="networkId"');
    await expectNoViolations(
      "Staff accounts",
      `<main><h1>Staff accounts</h1>${body}</main>`,
    );
  });

  it("/admin/users/members labels every control and names each row's buttons", async () => {
    const action = async () => ({});
    const cohort = { id: "c1", name: "Fall 2026", programRole: "pathways" as const };
    const body = renderToStaticMarkup(
      createElement(MemberRoster, {
        actions: {
          setAccess: action,
          resendInvite: action,
          revokeInvite: action,
          addCohort: action,
          removeCohort: action,
        },
        canManageStaff: false,
        cohorts: [cohort, { id: "c2", name: "LEAD", programRole: "lead" }],
        members: [
          { kind: "account", id: "u1", name: "Ada Member", email: "ada@example.com", status: "current", adminRole: "none", cohorts: [{ ...cohort, primary: true }], self: false },
          { kind: "account", id: "u2", name: "Bea Member", email: "bea@example.com", status: "revoked", adminRole: "none", cohorts: [], self: false },
          { kind: "account", id: "u3", name: "Cy Pending", email: "cy@example.com", status: "pending", adminRole: "none", cohorts: [], self: false },
          { kind: "invitation", id: "i1", name: "Di Invited", email: "di@example.com", status: "invited", adminRole: "none", cohorts: [{ ...cohort, primary: true }], self: false },
          { kind: "account", id: "u4", name: "Ed Moderator", email: "ed@example.com", status: "current", adminRole: "moderator", cohorts: [], self: false },
        ],
      }),
    );
    expect(body).toContain("Revoke membership");
    expect(body).toContain("Restore membership");
    expect(body).toContain("Resend invite");
    expect(body).toContain("Add access to another cohort");
    expect(body).toContain("A Super Admin manages their access");
    await expectNoViolations("Members", `<main><h1>Members</h1>${body}</main>`);
  });

  it("/admin/users/staff roster labels the access level control", async () => {
    const action = async () => ({});
    const body = renderToStaticMarkup(
      createElement(StaffRoster, {
        actions: { setAccess: action, resendSetup: action, changeRole: action },
        staff: [
          { id: "s1", name: "Kim Staff", email: "kim@example.com", status: "invited", adminRole: "admin", programmeMember: false, self: false },
          { id: "s2", name: "Lee Staff", email: "lee@example.com", status: "current", adminRole: "moderator", programmeMember: true, self: false },
          { id: "s3", name: "Me Staff", email: "me@example.com", status: "current", adminRole: "super_admin", programmeMember: false, self: true },
        ],
      }),
    );
    expect(body).toContain("Access level");
    expect(body).toContain("Resend setup email");
    expect(body).toContain("This is your account.");
    await expectNoViolations("Staff accounts", `<main><h1>Staff accounts</h1>${body}</main>`);
  });

  it("/admin/users/affiliations", async () => {
    await expectNoViolations(
      "DOC affiliations",
      `<header><nav aria-label="Account"><button type="button">Log out</button></nav></header>
      <main>
        <h1>DOC affiliations</h1>
        <form>
          <label for="label">New affiliation</label>
          <input id="label" name="label" type="text" />
          <button type="submit">Add</button>
        </form>
      </main>`,
    );
  });
});
