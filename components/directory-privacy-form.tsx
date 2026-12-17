"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { formSurfaceClassName } from "@/components/ui/card";
import { checkboxClassName } from "@/components/ui/input";
import { PROGRAM_LABELS, STAFF_ORGANIZATION } from "@/lib/db/program-labels";
import { cn } from "@/lib/utils";

export type DirectoryPrivacyFormState = {
  error?: string;
};

const INITIAL: DirectoryPrivacyFormState = {};

function ToggleRow({
  defaultChecked,
  hint,
  label,
  name,
}: {
  defaultChecked: boolean;
  hint?: string;
  label: string;
  name: string;
}) {
  return (
    <label className="flex min-h-touch cursor-pointer items-start gap-3 rounded-md border border-border bg-field px-3 py-3 shadow-xs transition-colors duration-fast ease-standard hover:border-border-strong">
      <input
        className={cn(checkboxClassName, "mt-0.5")}
        defaultChecked={defaultChecked}
        name={name}
        type="checkbox"
        value="true"
      />
      <span>
        <span className="block text-sm font-medium text-foreground">{label}</span>
        {hint ? <span className="mt-0.5 block text-xs text-muted-foreground">{hint}</span> : null}
      </span>
    </label>
  );
}

export function DirectoryPrivacyForm({
  listing,
  showTitle,
  showDocAffiliation,
  showEmail,
  title,
  docLabel,
  email,
  canAppear,
  staff,
  action,
}: {
  listing: boolean;
  showTitle: boolean;
  showDocAffiliation: boolean;
  showEmail: boolean;
  title: string;
  docLabel: string;
  email: string;
  canAppear: boolean;
  staff: boolean;
  action: (
    prev: DirectoryPrivacyFormState,
    formData: FormData,
  ) => Promise<DirectoryPrivacyFormState>;
}) {
  const [state, formAction] = useActionState(action, INITIAL);

  return (
    <form
      action={formAction}
      className={cn(formSurfaceClassName, "flex max-w-4xl flex-col gap-6")}
    >
      <p className="text-sm text-muted-foreground">
        {staff
          ? `If you appear, members of every programme can see you. Your name and ${STAFF_ORGANIZATION} are always shown. A staff listing has no DOC affiliation and no cohort. Title and email stay hidden unless you turn each one on. Listing is optional; you can still moderate without appearing.`
          : `If you appear in the directory, members in your same program can see you. Super Admin, Admin, and Moderator can see listed members of both programs. Your name and network are always shown while you are listed. DOC affiliation, title, and email stay hidden unless you turn each one on. Hiding a field hides it from every directory viewer, including staff — not only peers. Listing is also required to use the forum; posts show your first name and last initial, never an anonymous label.`}
      </p>
      {canAppear ? null : (
        <p className="text-sm text-muted-foreground">
          Only active {PROGRAM_LABELS.pathways} and {PROGRAM_LABELS.lead} members, and Amend staff accounts, can appear in the directory.
        </p>
      )}
      <div className="flex flex-col gap-3">
        <ToggleRow
          defaultChecked={listing}
          hint="Required to read and post in programme forums. Posts show your name."
          label="Appear in the member directory"
          name="listing"
        />
        <fieldset className="flex flex-col gap-3">
          <legend className="text-sm font-medium text-foreground">
            Optional fields (hidden unless turned on)
          </legend>
          <ToggleRow
            defaultChecked={showTitle}
            hint={title || undefined}
            label="Show title"
            name="showTitle"
          />
          {staff ? null : (
            <ToggleRow
              defaultChecked={showDocAffiliation}
              hint={docLabel || undefined}
              label="Show DOC affiliation"
              name="showDocAffiliation"
            />
          )}
          <ToggleRow
            defaultChecked={showEmail}
            hint={email || undefined}
            label="Show email"
            name="showEmail"
          />
        </fieldset>
      </div>
      {state.error ? (
        <p aria-live="polite" className="text-sm text-destructive" role="alert">
          {state.error}
        </p>
      ) : null}
      <Button className="self-start" type="submit">
        Save privacy settings
      </Button>
    </form>
  );
}
