ALTER TABLE "documents" DROP CONSTRAINT "documents_total";--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "rounding" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_total" CHECK ("documents"."total" > 0 and "documents"."rounding" between 0 and 49 and "documents"."total" + "documents"."rounding" = "documents"."taxed" + "documents"."exonerated" + "documents"."exempt");--> statement-breakpoint
-- A una junta que ya tiene su plan de cuentas le falta la del redondeo: va con el primer código libre
INSERT INTO "accounts" ("code", "name", "kind", "key")
SELECT (SELECT code FROM (SELECT n, '5.1.' || lpad(n::text, 2, '0') AS code FROM generate_series(6, 9999) n) free WHERE NOT EXISTS (SELECT 1 FROM "accounts" a WHERE a."code" = free.code) ORDER BY n LIMIT 1), 'Redondeos a favor del socio', 'gasto', 'redondeo'
WHERE EXISTS (SELECT 1 FROM "accounts") AND NOT EXISTS (SELECT 1 FROM "accounts" WHERE "key" = 'redondeo');
