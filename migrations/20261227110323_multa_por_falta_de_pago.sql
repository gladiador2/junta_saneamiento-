ALTER TABLE "documents" ADD COLUMN "with_period" text;--> statement-breakpoint
ALTER TABLE "receivables" ADD COLUMN "fined_on" date;--> statement-breakpoint
ALTER TABLE "receivables" ADD COLUMN "fined_by" integer;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_with_period_periods_period_fk" FOREIGN KEY ("with_period") REFERENCES "public"."periods"("period") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receivables" ADD CONSTRAINT "receivables_fined_by_documents_id_fk" FOREIGN KEY ("fined_by") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "documents_with_period" ON "documents" USING btree ("with_period") WHERE with_period is not null;--> statement-breakpoint
ALTER TABLE "fees" ADD CONSTRAINT "fees_unpaid" CHECK ("fees"."moment" is distinct from 'mora' or "fees"."fine");--> statement-breakpoint
-- Una factura aparte ya no cuenta para el corte, y no lleva multa por falta de pago
UPDATE "receivables" SET "kind" = 'aparte' FROM "documents" WHERE "documents"."id" = "receivables"."document_id" AND "receivables"."kind" = 'factura' AND "documents"."purpose" = 'aparte';--> statement-breakpoint
-- El arancel queda cargado, sin importe y sin usar
INSERT INTO "fees" ("name", "amount", "billing", "fine", "moment", "active") SELECT 'Multa por falta de pago', 0, 'aparte', true, 'mora', false WHERE EXISTS (SELECT 1 FROM "settings") ON CONFLICT DO NOTHING;
