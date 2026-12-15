-- Track resends so admins can see that a pending invitation was sent again.

ALTER TABLE "invitations"
  ADD COLUMN "resend_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "last_resent_at" TIMESTAMPTZ(6);

ALTER TABLE "invitations"
  ADD CONSTRAINT "invitations_resend_count_nonnegative" CHECK ("resend_count" >= 0);
