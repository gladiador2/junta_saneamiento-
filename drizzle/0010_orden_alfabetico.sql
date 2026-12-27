-- Los nombres se ordenan en español aunque la base se haya creado con otro orden: el de Neon deja la Ñ y los acentos después de la Z.
ALTER TABLE "customers" ALTER COLUMN "name" SET DATA TYPE text COLLATE "es-x-icu";--> statement-breakpoint
ALTER TABLE "zones" ALTER COLUMN "name" SET DATA TYPE text COLLATE "es-x-icu";--> statement-breakpoint
ALTER TABLE "categories" ALTER COLUMN "name" SET DATA TYPE text COLLATE "es-x-icu";--> statement-breakpoint
ALTER TABLE "plans" ALTER COLUMN "name" SET DATA TYPE text COLLATE "es-x-icu";--> statement-breakpoint
ALTER TABLE "fees" ALTER COLUMN "name" SET DATA TYPE text COLLATE "es-x-icu";--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "name" SET DATA TYPE text COLLATE "es-x-icu";--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "name" SET DATA TYPE text COLLATE "es-x-icu";
