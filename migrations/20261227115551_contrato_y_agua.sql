ALTER TABLE "connections" ADD COLUMN "contract_on" date;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "water_point" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "contract" text;