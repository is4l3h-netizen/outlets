CREATE TABLE "sandbox_payment" (
	"id" text PRIMARY KEY NOT NULL,
	"invoice_id" text NOT NULL,
	"account_ref" text NOT NULL,
	"amount" integer NOT NULL,
	"currency" text NOT NULL,
	"status" text DEFAULT 'initiated' NOT NULL,
	"refunded" integer DEFAULT 0 NOT NULL,
	"refund_calls" integer DEFAULT 0 NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"callback_url" text,
	"success_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sandbox_payment_invoice_id_unique" UNIQUE("invoice_id")
);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON sandbox_payment TO app_user, app_platform;
