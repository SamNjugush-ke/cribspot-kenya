-- W5 CF-2: newsletter interest tags ("for-sale"). Additive; existing rows get an empty list.
ALTER TABLE "NewsletterSubscriber" ADD COLUMN "interests" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
