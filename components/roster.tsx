"use client";

import Link from "next/link";
import { useActionState, useId, useState } from "react";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button, type ButtonProps } from "@/components/ui/button";
import { cardClassName } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { PROGRAM_LABELS } from "@/lib/db/program-labels";
import type {
  MemberRosterItem,
  RosterCohort,
  RosterStatus,
  StaffRole,
  StaffRosterItem,
} from "@/lib/registration/roster";
import { cn } from "@/lib/utils";

export type RosterFormState = { error?: string; message?: string };
export type RosterAction = (state: RosterFormState, formData: FormData) => Promise<RosterFormState>;

export type CohortChoice = Omit<RosterCohort, "primary">;

const INITIAL: RosterFormState = {};

const STATUS_LABELS: Record<RosterStatus, string> = {
  invited: "Invited",
  current: "Current",
  pending: "Pending approval",
  revoked: "Revoked",
};

const STATUS_TONES: Record<RosterStatus, BadgeTone> = {
  invited: "support",
  current: "primary",
  pending: "support",
  revoked: "neutral",
};

const STAFF_ROLE_LABELS: Record<StaffRole, string> = {
  moderator: "Moderator",
  admin: "Admin",
  super_admin: "Super Admin",
};

function staffRoleLabel(role: string): string | null {
  return role in STAFF_ROLE_LABELS ? STAFF_ROLE_LABELS[role as StaffRole] : null;
}

function cohortLabel(cohort: Pick<RosterCohort, "name" | "programRole">): string {
  return `${PROGRAM_LABELS[cohort.programRole]} · ${cohort.name}`;
}

function FormFeedback({ state }: { state: RosterFormState }) {
  if (state.error) {
    return (
      <p aria-live="polite" className="text-sm text-destructive" role="alert">
        {state.error}
      </p>
    );
  }
  if (state.message) {
    return (
      <p aria-live="polite" className="text-sm text-success" role="status">
        {state.message}
      </p>
    );
  }
  return null;
}

function ActionButton({
  action,
  fields,
  label,
  pendingLabel,
  ariaLabel,
  variant = "outline",
}: {
  action: RosterAction;
  fields: Record<string, string>;
  label: string;
  pendingLabel: string;
  ariaLabel: string;
  variant?: ButtonProps["variant"];
}) {
  const [state, formAction, pending] = useActionState(action, INITIAL);
  return (
    <form action={formAction} className="flex flex-col gap-1">
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} name={name} type="hidden" value={value} />
      ))}
      <Button aria-label={ariaLabel} disabled={pending} type="submit" variant={variant}>
        {pending ? pendingLabel : label}
      </Button>
      <FormFeedback state={state} />
    </form>
  );
}

function Filter({ id, label, value, onChange }: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex max-w-md flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        autoComplete="off"
        id={id}
        onChange={(event) => onChange(event.target.value)}
        type="search"
        value={value}
      />
    </div>
  );
}

function matches(item: { name: string; email: string }, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return (
    needle.length === 0 ||
    item.name.toLowerCase().includes(needle) ||
    item.email.toLowerCase().includes(needle)
  );
}

function EmptyState({ children }: { children: React.ReactNode }) {
  return (
    <p className={cn(cardClassName, "border-dashed p-6 text-center text-sm text-muted-foreground")}>
      {children}
    </p>
  );
}

function AddCohortForm({
  action,
  member,
  choices,
}: {
  action: RosterAction;
  member: MemberRosterItem;
  choices: CohortChoice[];
}) {
  const [state, formAction, pending] = useActionState(action, INITIAL);
  const selectId = useId();
  if (choices.length === 0) {
    return null;
  }
  return (
    <form action={formAction} className="flex flex-col gap-2">
      <input name="userId" type="hidden" value={member.id} />
      <Label htmlFor={selectId}>Add access to another cohort</Label>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1">
          <Select id={selectId} name="cohortId" required>
            <option value="">Select a cohort</option>
            {choices.map((cohort) => (
              <option key={cohort.id} value={cohort.id}>
                {cohortLabel(cohort)}
              </option>
            ))}
          </Select>
        </div>
        <Button
          aria-label={`Add access for ${member.name}`}
          disabled={pending}
          type="submit"
          variant="secondary"
        >
          {pending ? "Adding…" : "Add access"}
        </Button>
      </div>
      <FormFeedback state={state} />
    </form>
  );
}

function MemberCohorts({
  member,
  removeCohortAction,
}: {
  member: MemberRosterItem;
  removeCohortAction: RosterAction;
}) {
  if (member.cohorts.length === 0) {
    return <p className="text-sm text-muted-foreground">No programme yet.</p>;
  }
  return (
    <ul aria-label={`Programmes for ${member.name}`} className="flex flex-col gap-2">
      {member.cohorts.map((cohort) => (
        <li className="flex flex-wrap items-center gap-2 text-sm text-foreground" key={cohort.id}>
          <span>{cohortLabel(cohort)}</span>
          {cohort.primary ? <Badge>Primary</Badge> : null}
          {!cohort.primary && member.kind === "account" && member.status === "current" ? (
            <ActionButton
              action={removeCohortAction}
              ariaLabel={`Remove ${member.name} from ${cohort.name}`}
              fields={{ userId: member.id, cohortId: cohort.id }}
              label="Remove"
              pendingLabel="Removing…"
              variant="ghost"
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function MemberActions({
  member,
  canManageStaff,
  actions,
}: {
  member: MemberRosterItem;
  canManageStaff: boolean;
  actions: MemberRosterActions;
}) {
  if (member.self) {
    return <p className="text-sm text-muted-foreground">This is your account.</p>;
  }
  if (member.kind === "invitation") {
    return (
      <div className="flex flex-wrap gap-2">
        <ActionButton
          action={actions.resendInvite}
          ariaLabel={`Resend invitation to ${member.name}`}
          fields={{ invitationId: member.id }}
          label="Resend invite"
          pendingLabel="Sending…"
        />
        <ActionButton
          action={actions.revokeInvite}
          ariaLabel={`Revoke invitation for ${member.name}`}
          fields={{ invitationId: member.id }}
          label="Revoke invite"
          pendingLabel="Revoking…"
          variant="ghost"
        />
      </div>
    );
  }
  if (member.adminRole !== "none" && !canManageStaff) {
    return (
      <p className="text-sm text-muted-foreground">
        Has a staff role. A Super Admin manages their access.
      </p>
    );
  }
  switch (member.status) {
    case "pending":
      return (
        <Link
          className="text-sm text-primary underline-offset-4 hover:underline"
          href="/admin/users/pending"
        >
          Review in Pending users
        </Link>
      );
    case "current":
      return (
        <ActionButton
          action={actions.setAccess}
          ariaLabel={`Revoke membership for ${member.name}`}
          fields={{ userId: member.id, active: "false" }}
          label="Revoke membership"
          pendingLabel="Revoking…"
        />
      );
    case "revoked":
      return (
        <ActionButton
          action={actions.setAccess}
          ariaLabel={`Restore membership for ${member.name}`}
          fields={{ userId: member.id, active: "true" }}
          label="Restore membership"
          pendingLabel="Restoring…"
        />
      );
    case "invited":
      return null;
    default: {
      const _exhaustive: never = member.status;
      return _exhaustive;
    }
  }
}

export type MemberRosterActions = {
  setAccess: RosterAction;
  resendInvite: RosterAction;
  revokeInvite: RosterAction;
  addCohort: RosterAction;
  removeCohort: RosterAction;
};

export function MemberRoster({
  members,
  cohorts,
  canManageStaff,
  actions,
}: {
  members: MemberRosterItem[];
  cohorts: CohortChoice[];
  canManageStaff: boolean;
  actions: MemberRosterActions;
}) {
  const [query, setQuery] = useState("");
  const shown = members.filter((member) => matches(member, query));

  return (
    <section aria-labelledby="member-roster-heading" className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold text-foreground" id="member-roster-heading">
        Members ({members.length})
      </h2>
      <Filter id="member-filter" label="Find a member by name or email" onChange={setQuery} value={query} />
      {shown.length === 0 ? (
        <EmptyState>{members.length === 0 ? "No members yet." : "No members match."}</EmptyState>
      ) : (
        <ul className="grid gap-3">
          {shown.map((member) => {
            const held = new Set(member.cohorts.map((cohort) => cohort.id));
            const choices = cohorts.filter((cohort) => !held.has(cohort.id));
            const staffLabel = staffRoleLabel(member.adminRole);
            return (
              <li className={cn(cardClassName, "flex flex-col gap-4 p-4")} key={`${member.kind}-${member.id}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-foreground">{member.name}</span>
                      <Badge tone={STATUS_TONES[member.status]}>{STATUS_LABELS[member.status]}</Badge>
                      {staffLabel ? <Badge>{staffLabel}</Badge> : null}
                    </div>
                    <span className="break-all text-sm text-muted-foreground">{member.email}</span>
                  </div>
                  <MemberActions actions={actions} canManageStaff={canManageStaff} member={member} />
                </div>
                <MemberCohorts member={member} removeCohortAction={actions.removeCohort} />
                {member.kind === "account" && member.status === "current" ? (
                  <AddCohortForm action={actions.addCohort} choices={choices} member={member} />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function StaffRoleForm({ action, member }: { action: RosterAction; member: StaffRosterItem }) {
  const [state, formAction, pending] = useActionState(action, INITIAL);
  const selectId = useId();
  return (
    <form action={formAction} className="flex flex-col gap-2">
      <input name="userId" type="hidden" value={member.id} />
      <Label htmlFor={selectId}>Access level</Label>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        <div className="min-w-0 sm:w-56">
          <Select defaultValue={member.adminRole} id={selectId} name="adminRole" required>
            <option value="moderator">Moderator</option>
            <option value="admin">Admin</option>
            <option value="super_admin">Super Admin</option>
            {member.programmeMember ? <option value="none">No staff role</option> : null}
          </Select>
        </div>
        <Button
          aria-label={`Save access level for ${member.name}`}
          disabled={pending}
          type="submit"
          variant="secondary"
        >
          {pending ? "Saving…" : "Save"}
        </Button>
      </div>
      <FormFeedback state={state} />
    </form>
  );
}

export type StaffRosterActions = {
  setAccess: RosterAction;
  resendSetup: RosterAction;
  changeRole: RosterAction;
};

function StaffActions({ member, actions }: { member: StaffRosterItem; actions: StaffRosterActions }) {
  if (member.self) {
    return <p className="text-sm text-muted-foreground">This is your account.</p>;
  }
  return (
    <div className="flex flex-wrap gap-2">
      {member.status === "invited" ? (
        <ActionButton
          action={actions.resendSetup}
          ariaLabel={`Resend setup email to ${member.name}`}
          fields={{ userId: member.id }}
          label="Resend setup email"
          pendingLabel="Sending…"
        />
      ) : null}
      {member.status === "revoked" ? (
        <ActionButton
          action={actions.setAccess}
          ariaLabel={`Restore access for ${member.name}`}
          fields={{ userId: member.id, active: "true" }}
          label="Restore access"
          pendingLabel="Restoring…"
        />
      ) : (
        <ActionButton
          action={actions.setAccess}
          ariaLabel={`Revoke access for ${member.name}`}
          fields={{ userId: member.id, active: "false" }}
          label="Revoke access"
          pendingLabel="Revoking…"
          variant={member.status === "invited" ? "ghost" : "outline"}
        />
      )}
    </div>
  );
}

export function StaffRoster({
  staff,
  actions,
}: {
  staff: StaffRosterItem[];
  actions: StaffRosterActions;
}) {
  const [query, setQuery] = useState("");
  const shown = staff.filter((member) => matches(member, query));

  return (
    <section aria-labelledby="staff-roster-heading" className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold text-foreground" id="staff-roster-heading">
        Staff ({staff.length})
      </h2>
      <Filter id="staff-filter" label="Find staff by name or email" onChange={setQuery} value={query} />
      {shown.length === 0 ? (
        <EmptyState>{staff.length === 0 ? "No staff accounts yet." : "No staff match."}</EmptyState>
      ) : (
        <ul className="grid gap-3">
          {shown.map((member) => (
            <li className={cn(cardClassName, "flex flex-col gap-4 p-4")} key={member.id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-foreground">{member.name}</span>
                    <Badge tone={STATUS_TONES[member.status]}>{STATUS_LABELS[member.status]}</Badge>
                    {member.programmeMember ? <Badge>Also a programme member</Badge> : null}
                  </div>
                  <span className="break-all text-sm text-muted-foreground">{member.email}</span>
                </div>
                <StaffActions actions={actions} member={member} />
              </div>
              {member.self || member.status === "revoked" ? (
                <p className="text-sm text-foreground">
                  Access level: {STAFF_ROLE_LABELS[member.adminRole]}
                </p>
              ) : (
                <StaffRoleForm action={actions.changeRole} member={member} />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
