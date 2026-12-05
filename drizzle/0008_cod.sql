CREATE TYPE "public"."order_payment_method" AS ENUM('online', 'cod');--> statement-breakpoint
ALTER TYPE "public"."order_status" ADD VALUE 'awaiting_cod';--> statement-breakpoint
ALTER TABLE "order" DROP CONSTRAINT "order_total_consistent";--> statement-breakpoint
ALTER TABLE "order" ADD COLUMN "payment_method" "order_payment_method" DEFAULT 'online' NOT NULL;--> statement-breakpoint
ALTER TABLE "order" ADD COLUMN "cod_fee_halalas" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "store" ADD COLUMN "cod" jsonb DEFAULT '{"enabled":false,"feeHalalas":0,"maxHalalas":200000}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "order" ADD CONSTRAINT "order_total_consistent" CHECK ("order"."total_halalas" = "order"."subtotal_halalas" + "order"."shipping_halalas" + "order"."cod_fee_halalas");