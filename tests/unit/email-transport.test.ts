import { describe, expect, it } from "vitest";
import { EmailConfigError, fromAddress, smtpTransportOptions } from "@/lib/email/transport";
import type { AppEnv } from "@/lib/env";
import { INVITE_TTL_DAYS, inviteEmailText } from "@/lib/registration/invite";

const PLACEHOLDER_SECRET = "placeholder-not-a-real-password";

function settings(overrides: Partial<AppEnv> = {}): AppEnv {
  return {
    DATABASE_URL: "postgresql://unused",
    DATABASE_URL_MIGRATE: "postgresql://unused",
    AUTH_SECRET: "x".repeat(32),
    PII_ENCRYPTION_KEY: "a".repeat(64),
    EMAIL_LOOKUP_KEY: "b".repeat(64),
    SEED_PASSWORD: "seed-password-12",
    SEED_MFA_SECRET: undefined,
    EMAIL_TRANSPORT: "smtp",
    S3_ENDPOINT: "http://unused",
    S3_REGION: "unused",
    S3_BUCKET: "unused",
    S3_ACCESS_KEY_ID: "unused",
    S3_SECRET_ACCESS_KEY: "unused",
    CLAMD_HOST: undefined,
    CLAMD_PORT: undefined,
    POSTHOG_KEY: undefined,
    SMTP_HOST: "smtp.example.test",
    ...overrides,
  };
}

describe("SMTP transport options", () => {
  it("uses STARTTLS on 587 with credentials when a user is set", () => {
    const options = smtpTransportOptions(
      settings({ SMTP_USER: "mailer", SMTP_PASSWORD: PLACEHOLDER_SECRET }),
    );
    expect(options).toMatchObject({
      host: "smtp.example.test",
      port: 587,
      secure: false,
      requireTLS: true,
      auth: { user: "mailer", pass: PLACEHOLDER_SECRET },
    });
  });

  it("uses implicit TLS on port 465", () => {
    const options = smtpTransportOptions(
      settings({ SMTP_PORT: 465, SMTP_USER: "mailer", SMTP_PASSWORD: PLACEHOLDER_SECRET }),
    );
    expect(options).toMatchObject({ port: 465, secure: true, requireTLS: false });
  });

  it("keeps local Mailpit working without credentials or TLS", () => {
    const options = smtpTransportOptions(settings({ SMTP_HOST: "127.0.0.1", SMTP_PORT: 1025 }));
    expect(options).toMatchObject({ port: 1025, secure: false, requireTLS: false });
    expect(options.auth).toBeUndefined();
  });

  it("refuses a missing host, half credentials, and unencrypted SMTP in production", () => {
    expect(() => smtpTransportOptions(settings({ SMTP_HOST: undefined }))).toThrow(EmailConfigError);
    expect(() => smtpTransportOptions(settings({ SMTP_USER: "mailer" }))).toThrow(EmailConfigError);
    expect(() =>
      smtpTransportOptions(settings({ NODE_ENV: "production", SMTP_SECURITY: "none" })),
    ).toThrow(EmailConfigError);
  });

  it("never puts the password in a configuration error", () => {
    try {
      smtpTransportOptions(
        settings({ NODE_ENV: "production", SMTP_SECURITY: "none", SMTP_PASSWORD: PLACEHOLDER_SECRET, SMTP_USER: "mailer" }),
      );
    } catch (error) {
      expect(String(error)).not.toContain(PLACEHOLDER_SECRET);
      return;
    }
    throw new Error("expected a configuration error");
  });
});

describe("invitation email body", () => {
  it("greets by first name, names the group, explains the steps, and keeps the link", () => {
    const link = "https://example.test/invite/abc123";
    const text = inviteEmailText(link, { firstName: "Ginny", networkName: "LEAD: Womens Prisons 2026-27" });
    expect(text).toMatch(/^Hello Ginny,/);
    expect(text).toContain("You were invited as part of: LEAD: Womens Prisons 2026-27");
    expect(text).toContain("choose a password");
    expect(text).toContain(`expires in ${INVITE_TTL_DAYS} days`);
    expect(text.split("\n")).toContain(link);
  });
});

describe("sender address", () => {
  it("uses EMAIL_FROM when set", () => {
    expect(fromAddress(settings({ EMAIL_FROM: "Amend <members@example.test>" }))).toBe(
      "Amend <members@example.test>",
    );
  });

  it("requires EMAIL_FROM for real email in production, not for local json mail", () => {
    expect(() => fromAddress(settings({ NODE_ENV: "production" }))).toThrow(EmailConfigError);
    expect(fromAddress(settings({ NODE_ENV: "production", EMAIL_TRANSPORT: "json" }))).toBe(
      "Amend <noreply@local>",
    );
  });
});
