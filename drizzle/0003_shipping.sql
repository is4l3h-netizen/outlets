CREATE TYPE "public"."shipment_status" AS ENUM('label_created', 'in_transit', 'delivered', 'returned', 'cancelled');--> statement-breakpoint
CREATE TABLE "shipment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"carrier" text NOT NULL,
	"provider_ref" text,
	"tracking_number" text NOT NULL,
	"label_url" text,
	"status" "shipment_status" DEFAULT 'label_created' NOT NULL,
	"cost_halalas" integer NOT NULL,
	"last_event_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shipping_connection" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"mode" "payment_mode" DEFAULT 'test' NOT NULL,
	"client_id_enc" text,
	"client_secret_enc" text,
	"webhook_secret_enc" text,
	"warehouse_ref" text,
	"pickup" jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "shipment" ADD CONSTRAINT "shipment_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipment" ADD CONSTRAINT "shipment_order_id_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."order"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipping_connection" ADD CONSTRAINT "shipping_connection_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "shipment_provider_tracking" ON "shipment" USING btree ("provider","tracking_number");--> statement-breakpoint
CREATE INDEX "shipment_open" ON "shipment" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "shipping_connection_store_provider" ON "shipping_connection" USING btree ("store_id","provider");--> statement-breakpoint
-- Same store isolation as every other store table (see 0001_rls.sql).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['shipping_connection', 'shipment'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY store_isolation ON %I USING (store_id = app_current_store()) WITH CHECK (store_id = app_current_store())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO app_user, app_platform', t);
  END LOOP;
END
$$;
