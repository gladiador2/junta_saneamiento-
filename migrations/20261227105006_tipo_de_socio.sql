ALTER TABLE "customers" ADD COLUMN "kind" text DEFAULT 'fisica' NOT NULL;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "procurement" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "procurement_on" date;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "dncp_code" text DEFAULT '83101501-000' NOT NULL;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_state" CHECK (("customers"."kind" <> 'estado' or "customers"."ruc" is not null) and ("customers"."procurement" = '' or ("customers"."kind" = 'estado' and "customers"."procurement_on" is not null)));--> statement-breakpoint
-- Hasta acá no se preguntaba: los RUC de empresas e instituciones empiezan en 80 millones
UPDATE "customers" SET "kind" = 'juridica' WHERE length("ruc") = 8 AND "ruc" >= '80000000';
