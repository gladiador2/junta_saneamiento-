ALTER TABLE "meter_changes" ADD COLUMN "cause" text;--> statement-breakpoint
ALTER TABLE "meter_changes" ADD COLUMN "charge" jsonb;--> statement-breakpoint
ALTER TABLE "meter_changes" ADD COLUMN "document_id" integer;--> statement-breakpoint
ALTER TABLE "meter_changes" ADD COLUMN "waived_on" date;--> statement-breakpoint
ALTER TABLE "meter_changes" ADD COLUMN "waived_reason" text;--> statement-breakpoint
ALTER TABLE "meter_changes" ADD COLUMN "request_id" uuid;--> statement-breakpoint
ALTER TABLE "meter_changes" ADD CONSTRAINT "meter_changes_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meter_changes" ADD CONSTRAINT "meter_changes_request_id_unique" UNIQUE("request_id");--> statement-breakpoint
ALTER TABLE "meter_changes" ADD CONSTRAINT "meter_changes_charge" CHECK ("meter_changes"."charge" is null or "meter_changes"."cause" = 'destruido');--> statement-breakpoint
ALTER TABLE "meter_changes" ADD CONSTRAINT "meter_changes_settled" CHECK ("meter_changes"."document_id" is null or "meter_changes"."waived_on" is null);--> statement-breakpoint
-- El arancel queda cargado, sin importe y sin usar
INSERT INTO "fees" ("name", "amount", "billing", "fine", "moment", "active") SELECT 'Medidor destruido por el socio', 0, 'aparte', false, 'medidor', false WHERE EXISTS (SELECT 1 FROM "settings") ON CONFLICT DO NOTHING;
