import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import nodemailer from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport";
import { env, type AppEnv } from "@/lib/env";

const LOCAL_FROM = "Amend <noreply@local>";

export class EmailConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailConfigError";
  }
}

type SmtpSecurity = NonNullable<AppEnv["SMTP_SECURITY"]>;

function defaultPort(security: SmtpSecurity): number {
  switch (security) {
    case "tls":
      return 465;
    case "starttls":
      return 587;
    case "none":
      return 1025;
    default: {
      const _exhaustive: never = security;
      return _exhaustive;
    }
  }
}

export function smtpTransportOptions(settings: AppEnv): SMTPTransport.Options {
  if (!settings.SMTP_HOST) {
    throw new EmailConfigError("SMTP_HOST is required when EMAIL_TRANSPORT=smtp.");
  }
  if (Boolean(settings.SMTP_USER) !== Boolean(settings.SMTP_PASSWORD)) {
    throw new EmailConfigError("Set both SMTP_USER and SMTP_PASSWORD, or neither.");
  }
  const security: SmtpSecurity =
    settings.SMTP_SECURITY ??
    (settings.SMTP_PORT === 465 ? "tls" : settings.SMTP_USER ? "starttls" : "none");
  if (settings.NODE_ENV === "production" && security === "none") {
    throw new EmailConfigError("SMTP_SECURITY=none is not allowed in production.");
  }
  return {
    host: settings.SMTP_HOST,
    port: settings.SMTP_PORT ?? defaultPort(security),
    secure: security === "tls",
    requireTLS: security === "starttls",
    auth:
      settings.SMTP_USER && settings.SMTP_PASSWORD
        ? { user: settings.SMTP_USER, pass: settings.SMTP_PASSWORD }
        : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  };
}

export function fromAddress(settings: AppEnv): string {
  if (settings.EMAIL_FROM) {
    return settings.EMAIL_FROM;
  }
  if (settings.NODE_ENV === "production" && settings.EMAIL_TRANSPORT === "smtp") {
    throw new EmailConfigError("EMAIL_FROM is required when sending real email.");
  }
  return LOCAL_FROM;
}

export type ResetEmailInput = {
  to: string;
  resetUrl: string;
};

export type LifecycleEmailKind =
  | "invite"
  | "self_registration_confirmation"
  | "admin_pending_alert"
  | "welcome"
  | "set_password"
  | "staff_setup"
  | "registration_denied"
  | "invite_expiring_soon"
  | "invite_expired";

export type EventEmailKind =
  | "event_time_changed"
  | "event_cancelled"
  | "event_yes_invite"
  | "event_reminder";

export type LifecycleEmailInput = {
  kind: LifecycleEmailKind;
  to: string;
  vars?: Record<string, string>;
};

export type EventEmailInput = {
  kind: EventEmailKind;
  to: string;
  vars?: Record<string, string>;
};

function messageText(resetUrl: string): string {
  return `Use this link to reset your password. It expires in 60 minutes.\n${resetUrl}`;
}

function lifecycleCopy(kind: LifecycleEmailKind, vars: Record<string, string>): { subject: string; text: string } {
  switch (kind) {
    case "invite":
      return {
        subject: "Your invitation to join the Amend Member Network",
        text: vars.text ?? `You have 14 days to complete registration.\n${vars.link ?? ""}`,
      };
    case "self_registration_confirmation":
      return {
        subject: "We received your request",
        text: "If this email is eligible, you will receive further instructions.",
      };
    case "admin_pending_alert":
      return {
        subject: "New pending registration",
        text: "A new registration is waiting for review.",
      };
    case "welcome":
      return {
        subject: "You are in",
        text: "Your membership is active. You can sign in with the password you set.",
      };
    case "set_password":
      return {
        subject: "Set your password",
        text: `Use this link to set your password. It expires in 60 minutes.\n${vars.link ?? ""}`,
      };
    case "staff_setup":
      return {
        subject: "Set up your Amend staff account",
        text: [
          vars.firstName ? `Hello ${vars.firstName},` : "Hello,",
          "",
          "A Super Admin created an Amend staff account for you.",
          "It is not tied to one programme, so you can work across every programme and cohort.",
          "There is no DOC affiliation on this account. If you choose to appear in the directory, your organization is shown as Amend.",
          "",
          "Set your password with this link. It expires in 7 days:",
          vars.link ?? "",
          "",
          "Then sign in. If you were not expecting this, you can ignore this email.",
          "",
          "The Amend team",
        ].join("\n"),
      };
    case "registration_denied":
      return {
        subject: "Registration update",
        text: "We are unable to approve this request at this time.",
      };
    case "invite_expiring_soon":
      return {
        subject: "Invitation expiring soon",
        text: `This invitation expires in 3 days.\n${vars.link ?? ""}`,
      };
    case "invite_expired":
      return {
        subject: "Invitation expired",
        text: "An invitation expired unused.",
      };
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

function eventCopy(kind: EventEmailKind, vars: Record<string, string>): { subject: string; text: string } {
  const title = vars.title ?? "An event";
  const message = vars.message?.trim() ?? "";
  const starts = vars.startsAt ?? "";
  const location = vars.location ?? "";
  switch (kind) {
    case "event_time_changed":
      return {
        subject: `Event time updated: ${title}`,
        text: [
          `The time for ${title} has changed.`,
          starts ? `New start: ${starts}` : "",
          message,
        ]
          .filter((line) => line.length > 0)
          .join("\n"),
      };
    case "event_cancelled":
      return {
        subject: `Event cancelled: ${title}`,
        text: `${title} has been cancelled.`,
      };
    case "event_yes_invite":
      return {
        subject: `Calendar invite: ${title}`,
        text: [
          `You are confirmed for ${title}.`,
          starts ? `Starts: ${starts}` : "",
          location ? `Location: ${location}` : "",
          vars.joinUrl ? `Join: ${vars.joinUrl}` : "",
        ]
          .filter((line) => line.length > 0)
          .join("\n"),
      };
    case "event_reminder":
      return {
        subject: `Reminder: ${title} is tomorrow`,
        text: [`${title} starts in 24 hours.`, starts ? `Starts: ${starts}` : ""]
          .filter((line) => line.length > 0)
          .join("\n"),
      };
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

async function sendMail(payload: { to: string; subject: string; text: string }): Promise<void> {
  const settings = env();
  const message = {
    from: fromAddress(settings),
    to: payload.to,
    subject: payload.subject,
    text: payload.text,
  };

  switch (settings.EMAIL_TRANSPORT) {
    case "json": {
      const transporter = nodemailer.createTransport({ jsonTransport: true });
      const info = await transporter.sendMail(message);
      const dir = settings.EMAIL_JSON_DIR ?? ".tmp/mail";
      await mkdir(dir, { recursive: true });
      const body = typeof info.message === "string" ? info.message : JSON.stringify(info.message);
      await writeFile(join(dir, `${Date.now()}-${randomUUID()}.json`), body);
      return;
    }
    case "smtp": {
      const transporter = nodemailer.createTransport(smtpTransportOptions(settings));
      await transporter.sendMail(message);
      return;
    }
    default: {
      const _exhaustive: never = settings.EMAIL_TRANSPORT;
      return _exhaustive;
    }
  }
}

export async function sendResetEmail(input: ResetEmailInput): Promise<void> {
  await sendMail({
    to: input.to,
    subject: "Password reset",
    text: messageText(input.resetUrl),
  });
}

export async function sendLifecycleEmail(input: LifecycleEmailInput): Promise<void> {
  const copy = lifecycleCopy(input.kind, input.vars ?? {});
  await sendMail({ to: input.to, subject: copy.subject, text: copy.text });
}

export async function sendEventEmail(input: EventEmailInput): Promise<void> {
  const copy = eventCopy(input.kind, input.vars ?? {});
  await sendMail({ to: input.to, subject: copy.subject, text: copy.text });
}

export async function sendForumEmail(input: {
  to: string;
  subject: string;
  text: string;
}): Promise<void> {
  await sendMail(input);
}
