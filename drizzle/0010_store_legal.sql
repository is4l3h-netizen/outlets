ALTER TABLE "store" ADD COLUMN "legal" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "store" ADD COLUMN "policies" jsonb DEFAULT '{}'::jsonb NOT NULL;