CREATE TABLE "store_integration" (
	"store_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"secret_enc" text NOT NULL,
	"key_hint" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_integration_store_id_kind_pk" PRIMARY KEY("store_id","kind")
);
--> statement-breakpoint
ALTER TABLE "store_integration" ADD CONSTRAINT "store_integration_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE store_integration ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE store_integration FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY store_isolation ON store_integration USING (store_id = app_current_store()) WITH CHECK (store_id = app_current_store());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON store_integration TO app_user, app_platform;
