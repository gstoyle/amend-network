"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { cardClassName } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";

export type StaffAccountFormState = {
  message?: string;
  error?: string;
};

const INITIAL: StaffAccountFormState = {};

export function StaffAccountForm({
  action,
}: {
  action: (
    prev: StaffAccountFormState,
    formData: FormData,
  ) => Promise<StaffAccountFormState>;
}) {
  const [state, formAction, pending] = useActionState(action, INITIAL);

  return (
    <form action={formAction} className={cn(cardClassName, "flex max-w-xl flex-col gap-4 p-4 lg:p-6")}>
      <div className="flex flex-col gap-2">
        <Label htmlFor="email">Email</Label>
        <Input autoComplete="off" id="email" name="email" required type="email" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="firstName">First name</Label>
          <Input id="firstName" maxLength={80} name="firstName" required type="text" />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="lastName">Last name</Label>
          <Input id="lastName" maxLength={80} name="lastName" required type="text" />
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="title">Title (optional)</Label>
        <Input id="title" maxLength={120} name="title" type="text" />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="adminRole">Administrative role</Label>
        <Select id="adminRole" name="adminRole" required>
          <option value="">Select a role</option>
          <option value="moderator">Moderator</option>
          <option value="admin">Admin</option>
          <option value="super_admin">Super Admin</option>
        </Select>
      </div>
      <p className="text-sm text-muted-foreground">
        The account is not assigned to a programme or a DOC affiliation. They receive an
        email to set a password, and can then appear in the directory as Amend.
      </p>
      {state.message ? (
        <p aria-live="polite" className="text-sm text-success" role="status">
          {state.message}
        </p>
      ) : null}
      {state.error ? (
        <p aria-live="polite" className="text-sm text-destructive" role="alert">
          {state.error}
        </p>
      ) : null}
      <Button className="self-start" disabled={pending} type="submit">
        {pending ? "Creating…" : "Create staff account"}
      </Button>
    </form>
  );
}
