ALTER TABLE "cutoff_notices" ADD COLUMN "document_id" integer;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "stage" text DEFAULT 'normal' NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "warn_invoices" smallint DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "cutoff_notices" ADD CONSTRAINT "cutoff_notices_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cutoff_notices_document" ON "cutoff_notices" USING btree ("document_id") WHERE document_id is not null;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_stage" CHECK ("documents"."stage" = 'normal' or "documents"."purpose" = 'mensual');--> statement-breakpoint
-- El último aviso no puede venir después del corte
UPDATE "settings" SET "warn_invoices" = "cut_invoices" WHERE "cut_invoices" < 2;
