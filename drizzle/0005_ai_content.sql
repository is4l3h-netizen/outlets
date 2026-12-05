CREATE TABLE "ai_call_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"account_id" uuid,
	"task" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"status" text NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cost_micro_usd" integer DEFAULT 0 NOT NULL,
	"latency_ms" integer DEFAULT 0 NOT NULL,
	"output" jsonb,
	"image_key" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_task_config" (
	"task" text PRIMARY KEY NOT NULL,
	"provider" text DEFAULT 'anthropic' NOT NULL,
	"model" text NOT NULL,
	"effort" text DEFAULT 'medium' NOT NULL,
	"max_tokens" integer DEFAULT 4000 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "store_ai_setting" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"api_key_enc" text NOT NULL,
	"key_hint" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_call_log" ADD CONSTRAINT "ai_call_log_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_ai_setting" ADD CONSTRAINT "store_ai_setting_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_call_store_created" ON "ai_call_log" USING btree ("store_id","created_at");--> statement-breakpoint
ALTER TABLE ai_call_log ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE ai_call_log FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY store_isolation ON ai_call_log USING (store_id = app_current_store()) WITH CHECK (store_id = app_current_store());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_call_log TO app_user, app_platform;--> statement-breakpoint
GRANT SELECT ON ai_task_config TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_task_config TO app_platform;--> statement-breakpoint
INSERT INTO ai_task_config (task, provider, model, effort, max_tokens) VALUES ('product_copy', 'anthropic', 'claude-opus-5-5', 'medium', 4000) ON CONFLICT DO NOTHING;--> statement-breakpoint
ALTER TABLE store_ai_setting ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE store_ai_setting FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY store_isolation ON store_ai_setting USING (store_id = app_current_store()) WITH CHECK (store_id = app_current_store());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON store_ai_setting TO app_user, app_platform;
