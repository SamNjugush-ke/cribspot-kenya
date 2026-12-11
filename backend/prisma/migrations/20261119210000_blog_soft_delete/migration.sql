-- D-35 (T-045): blog Trash/Restore (soft delete). Additive.
ALTER TABLE "Blog" ADD COLUMN "deletedAt" TIMESTAMP(3);

CREATE INDEX "Blog_deletedAt_idx" ON "Blog"("deletedAt");
