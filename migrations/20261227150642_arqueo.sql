CREATE TABLE "cash_counts" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "cash_counts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"counted_at" timestamp with time zone NOT NULL,
	"detail" jsonb NOT NULL,
	"counted" bigint NOT NULL,
	"expected" bigint NOT NULL,
	"up_to" integer NOT NULL,
	"entry_id" integer,
	"note" text DEFAULT '' NOT NULL,
	"request_id" uuid NOT NULL,
	"user_id" integer,
	CONSTRAINT "cash_counts_entry_id_unique" UNIQUE("entry_id"),
	CONSTRAINT "cash_counts_request_id_unique" UNIQUE("request_id"),
	CONSTRAINT "cash_counts_counted" CHECK ("cash_counts"."counted" >= 0),
	CONSTRAINT "cash_counts_entry" CHECK (("cash_counts"."entry_id" is null) = ("cash_counts"."counted" = "cash_counts"."expected"))
);
--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "cash_limit" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "cash_counts" ADD CONSTRAINT "cash_counts_entry_id_journal_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_counts" ADD CONSTRAINT "cash_counts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- A una junta que ya tiene su plan de cuentas le falta la de las diferencias: va con el primer código libre
INSERT INTO "accounts" ("code", "name", "kind", "key")
SELECT (SELECT code FROM (SELECT n, '5.1.' || lpad(n::text, 2, '0') AS code FROM generate_series(7, 9999) n) free WHERE NOT EXISTS (SELECT 1 FROM "accounts" a WHERE a."code" = free.code) ORDER BY n LIMIT 1), 'Faltantes y sobrantes de caja', 'gasto', 'arqueo'
WHERE EXISTS (SELECT 1 FROM "accounts") AND NOT EXISTS (SELECT 1 FROM "accounts" WHERE "key" = 'arqueo');
