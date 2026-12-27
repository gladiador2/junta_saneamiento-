CREATE TABLE "accounts" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "accounts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"code" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"key" text,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "accounts_code_unique" UNIQUE("code"),
	CONSTRAINT "accounts_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "allocations" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "allocations_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"payment_id" integer NOT NULL,
	"receivable_id" integer NOT NULL,
	"amount" bigint NOT NULL,
	"erssan" bigint NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "audit_log_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"user_id" integer,
	"action" text NOT NULL,
	"detail" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "categories_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	CONSTRAINT "categories_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "charges" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "charges_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"connection_id" integer NOT NULL,
	"fee_id" integer NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"unit_price" bigint NOT NULL,
	"document_id" integer,
	"voided_at" timestamp with time zone,
	"user_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "charges_amount" CHECK ("charges"."quantity" > 0 and "charges"."unit_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "connection_services" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "connection_services_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"connection_id" integer NOT NULL,
	"fee_id" integer NOT NULL,
	"from_period" text NOT NULL,
	"until_period" text,
	CONSTRAINT "connection_services_period" CHECK ("connection_services"."from_period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' and ("connection_services"."until_period" is null or "connection_services"."until_period" >= "connection_services"."from_period"))
);
--> statement-breakpoint
CREATE TABLE "connections" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "connections_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"number" integer NOT NULL,
	"customer_id" integer NOT NULL,
	"zone_id" integer NOT NULL,
	"plan_id" integer NOT NULL,
	"previous_plan_id" integer,
	"metered_since" text,
	"address" text NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"meter_number" text,
	"status" text NOT NULL,
	"billed_from" text,
	"last_reading" integer DEFAULT 0 NOT NULL,
	"last_read_on" date,
	"pending_m3" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connections_number_unique" UNIQUE("number"),
	CONSTRAINT "connections_reading" CHECK ("connections"."last_reading" >= 0 and "connections"."pending_m3" >= 0)
);
--> statement-breakpoint
CREATE TABLE "counters" (
	"name" text PRIMARY KEY NOT NULL,
	"value" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "customers_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"ruc" text,
	"dv" smallint,
	"identity_type" smallint,
	"identity" text,
	"phone" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customers_document" CHECK (("customers"."ruc" is null) = ("customers"."dv" is null) and ("customers"."identity" is null) = ("customers"."identity_type" is null) and ("customers"."ruc" is null or "customers"."identity" is null))
);
--> statement-breakpoint
CREATE TABLE "cutoff_notices" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "cutoff_notices_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"connection_id" integer NOT NULL,
	"issued_on" date NOT NULL,
	"cut_on" date NOT NULL,
	"invoices" smallint NOT NULL,
	"debt" bigint NOT NULL,
	"late" bigint DEFAULT 0 NOT NULL,
	"closed_on" date,
	"user_id" integer
);
--> statement-breakpoint
CREATE TABLE "document_counters" (
	"document_type" smallint NOT NULL,
	"timbrado" text NOT NULL,
	"establishment" text NOT NULL,
	"point" text NOT NULL,
	"last_number" integer NOT NULL,
	CONSTRAINT "document_counters_document_type_timbrado_establishment_point_pk" PRIMARY KEY("document_type","timbrado","establishment","point")
);
--> statement-breakpoint
CREATE TABLE "document_events" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "document_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"document_id" integer,
	"cdc" text,
	"kind" text NOT NULL,
	"outcome" text NOT NULL,
	"message" text NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"user_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_lines" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "document_lines_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"document_id" integer NOT NULL,
	"kind" text NOT NULL,
	"description" text NOT NULL,
	"unit" text NOT NULL,
	"quantity" integer NOT NULL,
	"unit_price" bigint NOT NULL,
	"total" bigint NOT NULL,
	"tax" text NOT NULL,
	"vat" bigint NOT NULL,
	"erssan" boolean NOT NULL,
	"fine" boolean DEFAULT false NOT NULL,
	"fee_id" integer,
	"invoice_line_id" integer,
	CONSTRAINT "document_lines_total" CHECK ("document_lines"."quantity" > 0 and "document_lines"."total" = "document_lines"."quantity" * "document_lines"."unit_price")
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "documents_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"document_type" smallint NOT NULL,
	"purpose" text NOT NULL,
	"connection_id" integer NOT NULL,
	"customer_id" integer NOT NULL,
	"period" text,
	"related_document_id" integer,
	"reason" smallint,
	"timbrado" text NOT NULL,
	"establishment" text NOT NULL,
	"point" text NOT NULL,
	"number" integer NOT NULL,
	"cdc" text NOT NULL,
	"security_code" text NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"due_on" date,
	"cash_method" text,
	"customer_name" text NOT NULL,
	"customer_ruc" text,
	"customer_identity_type" smallint,
	"customer_identity" text,
	"total" bigint NOT NULL,
	"vat" bigint NOT NULL,
	"taxed" bigint NOT NULL,
	"exonerated" bigint NOT NULL,
	"exempt" bigint NOT NULL,
	"erssan_base" bigint NOT NULL,
	"erssan" bigint NOT NULL,
	"previous_balance" bigint DEFAULT 0 NOT NULL,
	"applied_credit" bigint DEFAULT 0 NOT NULL,
	"detail" jsonb NOT NULL,
	"request_id" uuid,
	"user_id" integer,
	"status" text DEFAULT 'pendiente' NOT NULL,
	"signed_xml" text,
	"qr_url" text,
	"sent_at" timestamp with time zone,
	"batch_number" text,
	"sifen_message" text,
	"approved_at" timestamp with time zone,
	CONSTRAINT "documents_cdc_unique" UNIQUE("cdc"),
	CONSTRAINT "documents_request_id_unique" UNIQUE("request_id"),
	CONSTRAINT "documents_monthly_period" CHECK (("documents"."purpose" = 'mensual') = ("documents"."period" is not null)),
	CONSTRAINT "documents_total" CHECK ("documents"."total" > 0 and "documents"."total" = "documents"."taxed" + "documents"."exonerated" + "documents"."exempt")
);
--> statement-breakpoint
CREATE TABLE "erssan_deposits" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "erssan_deposits_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"month" text NOT NULL,
	"amount" bigint NOT NULL,
	"deposited_on" date NOT NULL,
	"reference" text NOT NULL,
	"request_id" uuid,
	"user_id" integer,
	"voided_at" timestamp with time zone,
	CONSTRAINT "erssan_deposits_request_id_unique" UNIQUE("request_id"),
	CONSTRAINT "erssan_deposits_amount" CHECK ("erssan_deposits"."amount" > 0),
	CONSTRAINT "erssan_deposits_period" CHECK ("erssan_deposits"."month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
CREATE TABLE "fees" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "fees_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"amount" bigint NOT NULL,
	"tax" text DEFAULT 'regimen' NOT NULL,
	"erssan" boolean DEFAULT false NOT NULL,
	"billing" text DEFAULT 'mensual' NOT NULL,
	"fine" boolean DEFAULT false NOT NULL,
	"moment" text,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "fees_name_unique" UNIQUE("name"),
	CONSTRAINT "fees_amount" CHECK ("fees"."amount" >= 0),
	CONSTRAINT "fees_fine" CHECK (not "fees"."fine" or ("fees"."billing" = 'aparte' and not "fees"."erssan"))
);
--> statement-breakpoint
CREATE TABLE "journal_entries" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "journal_entries_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"date" date NOT NULL,
	"kind" text NOT NULL,
	"concept" text NOT NULL,
	"document_id" integer,
	"payment_id" integer,
	"deposit_id" integer,
	"receivable_id" integer,
	"reverses_id" integer,
	"request_id" uuid,
	"user_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "journal_entries_reverses_id_unique" UNIQUE("reverses_id"),
	CONSTRAINT "journal_entries_request_id_unique" UNIQUE("request_id")
);
--> statement-breakpoint
CREATE TABLE "journal_lines" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "journal_lines_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"entry_id" integer NOT NULL,
	"account_id" integer NOT NULL,
	"debit" bigint DEFAULT 0 NOT NULL,
	"credit" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "journal_lines_side" CHECK ("journal_lines"."debit" >= 0 and "journal_lines"."credit" >= 0 and ("journal_lines"."debit" = 0) <> ("journal_lines"."credit" = 0))
);
--> statement-breakpoint
CREATE TABLE "meter_changes" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "meter_changes_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"connection_id" integer NOT NULL,
	"changed_on" date NOT NULL,
	"old_meter" text,
	"final_reading" integer,
	"new_meter" text,
	"initial_reading" integer NOT NULL,
	"reason" text NOT NULL,
	"user_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "minimum_rates" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "minimum_rates_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"from_period" text NOT NULL,
	"enabled" boolean NOT NULL,
	"mode" text NOT NULL,
	"m3" integer NOT NULL,
	"amount" bigint NOT NULL,
	CONSTRAINT "minimum_rates_from_period_unique" UNIQUE("from_period"),
	CONSTRAINT "minimum_rates_from" CHECK ("minimum_rates"."from_period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "minimum_rates_positive" CHECK ("minimum_rates"."m3" >= 0 and "minimum_rates"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "payments_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"connection_id" integer NOT NULL,
	"receipt" integer,
	"amount" bigint NOT NULL,
	"method" text NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"paid_at" timestamp with time zone NOT NULL,
	"detail" jsonb NOT NULL,
	"document_id" integer,
	"request_id" uuid,
	"user_id" integer,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	CONSTRAINT "payments_receipt_unique" UNIQUE("receipt"),
	CONSTRAINT "payments_request_id_unique" UNIQUE("request_id"),
	CONSTRAINT "payments_amount" CHECK ("payments"."amount" > 0),
	CONSTRAINT "payments_receipt" CHECK (("payments"."receipt" is null) = ("payments"."method" = 'anterior'))
);
--> statement-breakpoint
CREATE TABLE "periods" (
	"period" text PRIMARY KEY NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "periods_period" CHECK ("periods"."period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "periods_days" CHECK ("periods"."starts_on" <= "periods"."ends_on")
);
--> statement-breakpoint
CREATE TABLE "plan_rates" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "plan_rates_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"plan_id" integer NOT NULL,
	"from_period" text NOT NULL,
	"amount" bigint NOT NULL,
	"included_m3" integer DEFAULT 0 NOT NULL,
	"excess_price" bigint DEFAULT 0 NOT NULL,
	"minimum_use" text DEFAULT 'general' NOT NULL,
	"minimum_m3" integer DEFAULT 0 NOT NULL,
	"minimum_amount" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "plan_rates_period" UNIQUE("plan_id","from_period"),
	CONSTRAINT "plan_rates_from" CHECK ("plan_rates"."from_period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "plan_rates_positive" CHECK ("plan_rates"."amount" >= 0 and "plan_rates"."included_m3" >= 0 and "plan_rates"."excess_price" >= 0 and "plan_rates"."minimum_m3" >= 0 and "plan_rates"."minimum_amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "plans" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "plans_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"category_id" integer NOT NULL,
	"metered" boolean NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "plans_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "readings" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "readings_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"connection_id" integer NOT NULL,
	"period" text NOT NULL,
	"previous" integer NOT NULL,
	"previous_on" date,
	"meter_number" text,
	"current" integer,
	"carried" integer DEFAULT 0 NOT NULL,
	"m3" integer NOT NULL,
	"estimate_reason" text,
	"real_m3" integer,
	"settled" boolean DEFAULT false NOT NULL,
	"adjusted_by" integer,
	"read_on" date NOT NULL,
	"document_id" integer,
	"user_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "readings_period" UNIQUE("connection_id","period"),
	CONSTRAINT "readings_estimated" CHECK ("readings"."current" is not null or "readings"."estimate_reason" is not null),
	CONSTRAINT "readings_m3" CHECK ("readings"."m3" >= 0 and "readings"."carried" >= 0 and ("readings"."real_m3" is null or "readings"."real_m3" >= 0))
);
--> statement-breakpoint
CREATE TABLE "receivables" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "receivables_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"connection_id" integer NOT NULL,
	"kind" text NOT NULL,
	"document_id" integer,
	"reference" text NOT NULL,
	"issued_on" date NOT NULL,
	"due_on" date NOT NULL,
	"total" bigint NOT NULL,
	"erssan" bigint NOT NULL,
	"paid" bigint DEFAULT 0 NOT NULL,
	"late_from" date NOT NULL,
	"late_accrued" bigint DEFAULT 0 NOT NULL,
	"voided_at" timestamp with time zone,
	CONSTRAINT "receivables_document_id_unique" UNIQUE("document_id"),
	CONSTRAINT "receivables_paid" CHECK ("receivables"."paid" between 0 and "receivables"."total"),
	CONSTRAINT "receivables_erssan" CHECK ("receivables"."erssan" between 0 and "receivables"."total"),
	CONSTRAINT "receivables_late" CHECK ("receivables"."late_accrued" >= 0)
);
--> statement-breakpoint
CREATE TABLE "service_events" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "service_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"connection_id" integer NOT NULL,
	"kind" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"happened_on" date NOT NULL,
	"user_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"name" text NOT NULL,
	"legal_name" text NOT NULL,
	"ruc" text NOT NULL,
	"dv" smallint NOT NULL,
	"taxpayer_type" smallint DEFAULT 2 NOT NULL,
	"address" text DEFAULT '' NOT NULL,
	"house_number" integer DEFAULT 0 NOT NULL,
	"department_code" smallint DEFAULT 0 NOT NULL,
	"district_code" integer DEFAULT 0 NOT NULL,
	"city_code" integer DEFAULT 0 NOT NULL,
	"city_name" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"activity_code" text DEFAULT '' NOT NULL,
	"activity_name" text DEFAULT '' NOT NULL,
	"logo" text,
	"logo_version" integer DEFAULT 0 NOT NULL,
	"color" text DEFAULT '#087f78' NOT NULL,
	"account_prefix" text DEFAULT '' NOT NULL,
	"vat_regime" text DEFAULT 'exonerada' NOT NULL,
	"vat_ruling" text DEFAULT '' NOT NULL,
	"prices_include_vat" boolean DEFAULT true NOT NULL,
	"erssan_rate" integer DEFAULT 200 NOT NULL,
	"erssan_tax" text DEFAULT 'exento' NOT NULL,
	"due_days" smallint DEFAULT 15 NOT NULL,
	"late_rate" integer DEFAULT 0 NOT NULL,
	"late_grace_days" smallint DEFAULT 0 NOT NULL,
	"cut_invoices" smallint DEFAULT 3 NOT NULL,
	"cut_notice_days" smallint DEFAULT 15 NOT NULL,
	"cut_charge" text DEFAULT 'minimo' NOT NULL,
	"payment_places" text DEFAULT '' NOT NULL,
	"claims" text DEFAULT '' NOT NULL,
	"erssan_contact" text DEFAULT '' NOT NULL,
	"invoice_message" text DEFAULT '' NOT NULL,
	"timbrado" text DEFAULT '' NOT NULL,
	"timbrado_start" text DEFAULT '' NOT NULL,
	"establishment" text DEFAULT '001' NOT NULL,
	"point" text DEFAULT '001' NOT NULL,
	"send_mode" text DEFAULT 'automatico' NOT NULL,
	"sifen_production" boolean DEFAULT false NOT NULL,
	"sifen_sending" boolean DEFAULT false NOT NULL,
	"certificate" text,
	"certificate_password" text,
	"csc" text,
	"csc_id" text DEFAULT '0001' NOT NULL,
	CONSTRAINT "settings_single" CHECK ("settings"."id" = 1),
	CONSTRAINT "settings_logo" CHECK (length("settings"."logo") <= 600000)
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "users_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"username" text NOT NULL,
	"name" text NOT NULL,
	"role" text NOT NULL,
	"password_hash" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"failed_attempts" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	CONSTRAINT "users_username_unique" UNIQUE("username")
);
--> statement-breakpoint
CREATE TABLE "voided_ranges" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "voided_ranges_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"document_type" smallint NOT NULL,
	"timbrado" text NOT NULL,
	"establishment" text NOT NULL,
	"point" text NOT NULL,
	"first_number" integer NOT NULL,
	"last_number" integer NOT NULL,
	"reason" text NOT NULL,
	"user_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "zones" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "zones_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	CONSTRAINT "zones_name_unique" UNIQUE("name")
);
--> statement-breakpoint
ALTER TABLE "allocations" ADD CONSTRAINT "allocations_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "allocations" ADD CONSTRAINT "allocations_receivable_id_receivables_id_fk" FOREIGN KEY ("receivable_id") REFERENCES "public"."receivables"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "charges" ADD CONSTRAINT "charges_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "charges" ADD CONSTRAINT "charges_fee_id_fees_id_fk" FOREIGN KEY ("fee_id") REFERENCES "public"."fees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "charges" ADD CONSTRAINT "charges_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "charges" ADD CONSTRAINT "charges_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connection_services" ADD CONSTRAINT "connection_services_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connection_services" ADD CONSTRAINT "connection_services_fee_id_fees_id_fk" FOREIGN KEY ("fee_id") REFERENCES "public"."fees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_zone_id_zones_id_fk" FOREIGN KEY ("zone_id") REFERENCES "public"."zones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_previous_plan_id_plans_id_fk" FOREIGN KEY ("previous_plan_id") REFERENCES "public"."plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cutoff_notices" ADD CONSTRAINT "cutoff_notices_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cutoff_notices" ADD CONSTRAINT "cutoff_notices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_events" ADD CONSTRAINT "document_events_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_events" ADD CONSTRAINT "document_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_lines" ADD CONSTRAINT "document_lines_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_lines" ADD CONSTRAINT "document_lines_fee_id_fees_id_fk" FOREIGN KEY ("fee_id") REFERENCES "public"."fees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_lines" ADD CONSTRAINT "document_lines_invoice_line_id_document_lines_id_fk" FOREIGN KEY ("invoice_line_id") REFERENCES "public"."document_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_period_periods_period_fk" FOREIGN KEY ("period") REFERENCES "public"."periods"("period") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_related_document_id_documents_id_fk" FOREIGN KEY ("related_document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erssan_deposits" ADD CONSTRAINT "erssan_deposits_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_deposit_id_erssan_deposits_id_fk" FOREIGN KEY ("deposit_id") REFERENCES "public"."erssan_deposits"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_receivable_id_receivables_id_fk" FOREIGN KEY ("receivable_id") REFERENCES "public"."receivables"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_reverses_id_journal_entries_id_fk" FOREIGN KEY ("reverses_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_entry_id_journal_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meter_changes" ADD CONSTRAINT "meter_changes_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meter_changes" ADD CONSTRAINT "meter_changes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_rates" ADD CONSTRAINT "plan_rates_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "readings" ADD CONSTRAINT "readings_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "readings" ADD CONSTRAINT "readings_period_periods_period_fk" FOREIGN KEY ("period") REFERENCES "public"."periods"("period") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "readings" ADD CONSTRAINT "readings_adjusted_by_documents_id_fk" FOREIGN KEY ("adjusted_by") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "readings" ADD CONSTRAINT "readings_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "readings" ADD CONSTRAINT "readings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receivables" ADD CONSTRAINT "receivables_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receivables" ADD CONSTRAINT "receivables_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_events" ADD CONSTRAINT "service_events_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_events" ADD CONSTRAINT "service_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voided_ranges" ADD CONSTRAINT "voided_ranges_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "allocations_payment" ON "allocations" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX "allocations_receivable" ON "allocations" USING btree ("receivable_id");--> statement-breakpoint
CREATE INDEX "allocations_at" ON "allocations" USING btree ("at");--> statement-breakpoint
CREATE INDEX "audit_log_action" ON "audit_log" USING btree ("action","id");--> statement-breakpoint
CREATE INDEX "charges_connection" ON "charges" USING btree ("connection_id");--> statement-breakpoint
CREATE INDEX "charges_document" ON "charges" USING btree ("document_id") WHERE document_id is not null;--> statement-breakpoint
CREATE INDEX "connection_services_connection" ON "connection_services" USING btree ("connection_id");--> statement-breakpoint
CREATE INDEX "connections_customer" ON "connections" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "connections_zone" ON "connections" USING btree ("zone_id","number");--> statement-breakpoint
CREATE INDEX "connections_status" ON "connections" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "connections_meter" ON "connections" USING btree ("meter_number") WHERE status <> 'baja';--> statement-breakpoint
CREATE UNIQUE INDEX "customers_ruc" ON "customers" USING btree ("ruc") WHERE ruc is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "customers_identity" ON "customers" USING btree ("identity_type","identity") WHERE identity is not null;--> statement-breakpoint
CREATE INDEX "cutoff_notices_connection" ON "cutoff_notices" USING btree ("connection_id");--> statement-breakpoint
CREATE UNIQUE INDEX "cutoff_notices_open" ON "cutoff_notices" USING btree ("connection_id") WHERE closed_on is null;--> statement-breakpoint
CREATE INDEX "document_events_document" ON "document_events" USING btree ("document_id","id");--> statement-breakpoint
CREATE INDEX "document_lines_document" ON "document_lines" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "document_lines_invoice" ON "document_lines" USING btree ("invoice_line_id") WHERE invoice_line_id is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "documents_number" ON "documents" USING btree ("timbrado","document_type","establishment","point","number");--> statement-breakpoint
CREATE UNIQUE INDEX "documents_monthly" ON "documents" USING btree ("connection_id","period") WHERE purpose = 'mensual' and status not in ('cancelado', 'inutilizado');--> statement-breakpoint
CREATE INDEX "documents_connection" ON "documents" USING btree ("connection_id","id");--> statement-breakpoint
CREATE INDEX "documents_status" ON "documents" USING btree ("status");--> statement-breakpoint
CREATE INDEX "documents_issued" ON "documents" USING btree ("issued_at");--> statement-breakpoint
CREATE INDEX "documents_period" ON "documents" USING btree ("period");--> statement-breakpoint
CREATE INDEX "documents_related" ON "documents" USING btree ("related_document_id") WHERE related_document_id is not null;--> statement-breakpoint
CREATE INDEX "erssan_deposits_month" ON "erssan_deposits" USING btree ("month");--> statement-breakpoint
CREATE INDEX "journal_entries_date" ON "journal_entries" USING btree ("date","id");--> statement-breakpoint
CREATE INDEX "journal_entries_document" ON "journal_entries" USING btree ("document_id") WHERE document_id is not null;--> statement-breakpoint
CREATE INDEX "journal_entries_payment" ON "journal_entries" USING btree ("payment_id") WHERE payment_id is not null;--> statement-breakpoint
CREATE INDEX "journal_lines_entry" ON "journal_lines" USING btree ("entry_id");--> statement-breakpoint
CREATE INDEX "journal_lines_account" ON "journal_lines" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "meter_changes_connection" ON "meter_changes" USING btree ("connection_id");--> statement-breakpoint
CREATE INDEX "payments_connection" ON "payments" USING btree ("connection_id","id");--> statement-breakpoint
CREATE INDEX "payments_paid" ON "payments" USING btree ("paid_at");--> statement-breakpoint
CREATE UNIQUE INDEX "periods_open" ON "periods" USING btree ((closed_at is null)) WHERE closed_at is null;--> statement-breakpoint
CREATE INDEX "readings_by_period" ON "readings" USING btree ("period");--> statement-breakpoint
CREATE INDEX "readings_document" ON "readings" USING btree ("document_id") WHERE document_id is not null;--> statement-breakpoint
CREATE INDEX "readings_adjusted" ON "readings" USING btree ("adjusted_by") WHERE adjusted_by is not null;--> statement-breakpoint
CREATE INDEX "receivables_connection" ON "receivables" USING btree ("connection_id","due_on");--> statement-breakpoint
CREATE INDEX "receivables_owed" ON "receivables" USING btree ("due_on") WHERE paid < total and voided_at is null;--> statement-breakpoint
CREATE INDEX "service_events_connection" ON "service_events" USING btree ("connection_id","id");--> statement-breakpoint
CREATE INDEX "sessions_user" ON "sessions" USING btree ("user_id");