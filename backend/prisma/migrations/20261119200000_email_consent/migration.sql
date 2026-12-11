-- D-34 (T-044): double opt-in and unsubscribe for alerts and the newsletter. Additive.
-- Existing alerts have no consent record, so they stay unconfirmed and are no longer emailed.
CREATE TYPE "NewsletterStatus" AS ENUM ('PENDING', 'CONFIRMED', 'UNSUBSCRIBED');

ALTER TABLE "Alert" ADD COLUMN "confirmTokenHash" TEXT,
ADD COLUMN "confirmExpiresAt" TIMESTAMP(3),
ADD COLUMN "confirmedAt" TIMESTAMP(3),
ADD COLUMN "unsubscribeToken" TEXT,
ADD COLUMN "unsubscribedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "Alert_confirmTokenHash_key" ON "Alert"("confirmTokenHash");
CREATE UNIQUE INDEX "Alert_unsubscribeToken_key" ON "Alert"("unsubscribeToken");

CREATE TABLE "NewsletterSubscriber" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "status" "NewsletterStatus" NOT NULL DEFAULT 'PENDING',
    "confirmTokenHash" TEXT,
    "confirmExpiresAt" TIMESTAMP(3),
    "unsubscribeToken" TEXT NOT NULL,
    "confirmedAt" TIMESTAMP(3),
    "unsubscribedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "NewsletterSubscriber_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "NewsletterSubscriber_email_key" ON "NewsletterSubscriber"("email");
CREATE UNIQUE INDEX "NewsletterSubscriber_confirmTokenHash_key" ON "NewsletterSubscriber"("confirmTokenHash");
CREATE UNIQUE INDEX "NewsletterSubscriber_unsubscribeToken_key" ON "NewsletterSubscriber"("unsubscribeToken");
