import { z } from "zod";

const hexKey = z
  .string()
  .length(64)
  .regex(/^[0-9a-fA-F]+$/, "expected 32-byte hex key");

const emptyToUndefined = z
  .string()
  .optional()
  .transform((value) => (value && value.trim().length > 0 ? value : undefined));

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  DATABASE_URL_MIGRATE: z.string().min(1),
  AUTH_SECRET: z.string().min(32),
  PII_ENCRYPTION_KEY: hexKey,
  EMAIL_LOOKUP_KEY: hexKey,
  SEED_PASSWORD: z.string().min(12),
  SEED_MFA_SECRET: emptyToUndefined,
  EMAIL_TRANSPORT: z.enum(["json", "smtp"]).default("json"),
  EMAIL_JSON_DIR: z.string().optional(),
  SMTP_HOST: emptyToUndefined,
  SMTP_PORT: z.preprocess(
    (value) => (value === "" || value === undefined ? undefined : value),
    z.coerce.number().int().positive().optional(),
  ),
  SMTP_SECURITY: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.enum(["none", "starttls", "tls"]).optional(),
  ),
  SMTP_USER: emptyToUndefined,
  SMTP_PASSWORD: emptyToUndefined,
  EMAIL_FROM: emptyToUndefined,
  AUTH_URL: z.string().optional(),
  ADMIN_ALERT_EMAIL: z.string().min(1).optional(),
  NODE_ENV: z.enum(["development", "test", "production"]).optional(),
  S3_ENDPOINT: z.string().min(1),
  S3_REGION: z.string().min(1),
  S3_BUCKET: z.string().min(1),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  CLAMD_HOST: emptyToUndefined,
  CLAMD_PORT: z.preprocess(
    (value) => (value === "" || value === undefined ? undefined : value),
    z.coerce.number().int().positive().optional(),
  ),
  POSTHOG_KEY: emptyToUndefined,
});

export type AppEnv = z.infer<typeof envSchema>;

let cached: AppEnv | undefined;

function applyNonProductionStorageFallbacks(): void {
  if (process.env.NODE_ENV === "production") {
    return;
  }
  process.env.S3_ENDPOINT ||= "http://127.0.0.1:9000";
  process.env.S3_REGION ||= "us-east-1";
  process.env.S3_BUCKET ||= "amend-resources";
  process.env.S3_ACCESS_KEY_ID ||= "minioadmin";
  process.env.S3_SECRET_ACCESS_KEY ||= "minioadmin";
}

// Auth.js reads AUTH_URL for sign-in redirects, so it must only ever hold the public
// address an operator chose; never copy the platform host into it.
function normalizeAuthUrl(): void {
  if (process.env.AUTH_URL) {
    process.env.AUTH_URL = process.env.AUTH_URL.trim().replace(/\/+$/, "");
  }
}

/** Base URL for links in outgoing email. */
export function publicSiteUrl(): string {
  const configured = env().AUTH_URL || process.env.RENDER_EXTERNAL_URL?.trim();
  return (configured || "http://127.0.0.1:3000").replace(/\/+$/, "");
}

export function env(): AppEnv {
  if (!cached) {
    applyNonProductionStorageFallbacks();
    normalizeAuthUrl();
    cached = envSchema.parse(process.env);
  }
  return cached;
}

export function resetEnvCache(): void {
  cached = undefined;
}
