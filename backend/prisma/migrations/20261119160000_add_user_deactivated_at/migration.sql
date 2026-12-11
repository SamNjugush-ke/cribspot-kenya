-- D-39 (T-042): self-deactivation; additive.
ALTER TABLE "User" ADD COLUMN "deactivatedAt" TIMESTAMP(3);
