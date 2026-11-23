-- Wygenerowane przez drizzle-kit, z JEDNĄ ręczną zmianą: unikalne indeksy (…_tenant_id_id_unique), będące celem
-- złożonych kluczy obcych, są tworzone PRZED ALTER TABLE … FOREIGN KEY (drizzle-kit dawał je po, co kończy się
-- błędem 42830, gdy tabela i jej FK powstają w jednej migracji). Snapshot schematu bez zmian.
CREATE TABLE "invoice_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"name" text NOT NULL,
	"unit" text,
	"quantity_milli" integer NOT NULL,
	"unit_price_cents" integer NOT NULL,
	"vat_rate" text NOT NULL,
	"net_cents" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_lines_position_positive" CHECK (position >= 1),
	CONSTRAINT "invoice_lines_name_length" CHECK (length(btrim(name)) between 1 and 512),
	CONSTRAINT "invoice_lines_unit_length" CHECK (unit is null or length(btrim(unit)) between 1 and 50),
	CONSTRAINT "invoice_lines_quantity_range" CHECK (quantity_milli between 1 and 100000000),
	CONSTRAINT "invoice_lines_unit_price_range" CHECK (unit_price_cents between 0 and 100000000),
	CONSTRAINT "invoice_lines_vat_rate_valid" CHECK (vat_rate in ('23', '8', '5', '0 KR', 'zw')),
	CONSTRAINT "invoice_lines_net_range" CHECK (net_cents between 0 and 1000000000)
);
--> statement-breakpoint
CREATE TABLE "invoice_number_counters" (
	"tenant_id" uuid NOT NULL,
	"series_id" uuid NOT NULL,
	"period_key" text NOT NULL,
	"last_number" integer NOT NULL,
	CONSTRAINT "invoice_number_counters_series_id_period_key_pk" PRIMARY KEY("series_id","period_key"),
	CONSTRAINT "invoice_number_counters_period_key_format" CHECK (period_key ~ '^([0-9]{4}(-[0-9]{2})?)?$'),
	CONSTRAINT "invoice_number_counters_last_number_positive" CHECK (last_number >= 1)
);
--> statement-breakpoint
CREATE TABLE "invoice_series" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"pattern" text NOT NULL,
	"reset_period" text DEFAULT 'month' NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_series_name_length" CHECK (length(btrim(name)) between 1 and 100),
	CONSTRAINT "invoice_series_pattern_has_counter" CHECK (length(pattern) between 3 and 100
        and length(pattern) - length(replace(pattern, '{N}', '')) = 3),
	CONSTRAINT "invoice_series_reset_valid" CHECK (reset_period in ('month', 'year', 'none'))
);
--> statement-breakpoint
CREATE TABLE "invoice_vat_summary" (
	"tenant_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"rate" text NOT NULL,
	"net_cents" integer NOT NULL,
	"vat_cents" integer NOT NULL,
	CONSTRAINT "invoice_vat_summary_invoice_id_rate_pk" PRIMARY KEY("invoice_id","rate"),
	CONSTRAINT "invoice_vat_summary_rate_valid" CHECK (rate in ('23', '8', '5', '0 KR', 'zw')),
	CONSTRAINT "invoice_vat_summary_amounts_range" CHECK (net_cents between 0 and 2000000000 and vat_cents >= 0),
	CONSTRAINT "invoice_vat_summary_zero_rate_no_vat" CHECK (rate not in ('0 KR', 'zw') or vat_cents = 0)
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text DEFAULT 'VAT' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"series_id" uuid,
	"number" text,
	"client_id" uuid NOT NULL,
	"issue_date" date,
	"sale_date" date,
	"period_from" date,
	"period_to" date,
	"buyer_name" text NOT NULL,
	"buyer_nip" text,
	"buyer_address_l1" text,
	"buyer_address_l2" text,
	"seller_name" text,
	"seller_nip" text,
	"seller_address_l1" text,
	"seller_address_l2" text,
	"seller_vat_status" text,
	"exemption_basis" text,
	"payment_due_date" date,
	"payment_form" smallint,
	"bank_account" text,
	"notes" text,
	"total_net_cents" integer DEFAULT 0 NOT NULL,
	"total_vat_cents" integer DEFAULT 0 NOT NULL,
	"total_gross_cents" integer DEFAULT 0 NOT NULL,
	"issued_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoices_kind_valid" CHECK (kind in ('VAT')),
	CONSTRAINT "invoices_status_valid" CHECK (status in ('draft', 'issued')),
	CONSTRAINT "invoices_number_length" CHECK (number is null or length(btrim(number)) between 1 and 256),
	CONSTRAINT "invoices_draft_has_no_number" CHECK (status = 'issued' or number is null),
	CONSTRAINT "invoices_buyer_name_length" CHECK (length(btrim(buyer_name)) between 1 and 512),
	CONSTRAINT "invoices_buyer_nip_format" CHECK (buyer_nip is null or buyer_nip ~ '^[0-9]{10}$'),
	CONSTRAINT "invoices_seller_nip_format" CHECK (seller_nip is null or seller_nip ~ '^[0-9]{10}$'),
	CONSTRAINT "invoices_text_lengths" CHECK (length(buyer_address_l1) <= 512 and length(buyer_address_l2) <= 512
        and length(seller_name) <= 512 and length(seller_address_l1) <= 512
        and length(seller_address_l2) <= 512 and length(notes) <= 2000),
	CONSTRAINT "invoices_period_consistent" CHECK ((period_from is null) = (period_to is null) and (period_from is null or period_from <= period_to)),
	CONSTRAINT "invoices_payment_form_valid" CHECK (payment_form is null or payment_form between 1 and 7),
	CONSTRAINT "invoices_bank_account_format" CHECK (bank_account is null or bank_account ~ '^[0-9]{10,34}$'),
	CONSTRAINT "invoices_seller_vat_status_valid" CHECK (seller_vat_status is null or seller_vat_status in ('active', 'exempt')),
	CONSTRAINT "invoices_exemption_basis_length" CHECK (exemption_basis is null or length(btrim(exemption_basis)) between 1 and 500),
	CONSTRAINT "invoices_totals_consistent" CHECK (total_gross_cents = total_net_cents + total_vat_cents),
	CONSTRAINT "invoices_vat_totals_nonnegative" CHECK (kind <> 'VAT' or (total_net_cents >= 0 and total_vat_cents >= 0)),
	CONSTRAINT "invoices_issued_complete" CHECK (status <> 'issued' or (
        number is not null and series_id is not null and issue_date is not null and issued_at is not null
        and seller_name is not null and seller_nip is not null and seller_address_l1 is not null
        and seller_vat_status is not null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_series_tenant_id_id_unique" ON "invoice_series" USING btree ("tenant_id","id");
--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_tenant_id_id_unique" ON "invoices" USING btree ("tenant_id","id");
--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "vat_status" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "vat_exemption_basis" text;--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_invoice_id_tenant_id_invoices_id_tenant_id_fk" FOREIGN KEY ("invoice_id","tenant_id") REFERENCES "public"."invoices"("id","tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_number_counters" ADD CONSTRAINT "invoice_number_counters_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_number_counters" ADD CONSTRAINT "invoice_number_counters_series_id_tenant_id_invoice_series_id_tenant_id_fk" FOREIGN KEY ("series_id","tenant_id") REFERENCES "public"."invoice_series"("id","tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_series" ADD CONSTRAINT "invoice_series_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_vat_summary" ADD CONSTRAINT "invoice_vat_summary_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_vat_summary" ADD CONSTRAINT "invoice_vat_summary_invoice_id_tenant_id_invoices_id_tenant_id_fk" FOREIGN KEY ("invoice_id","tenant_id") REFERENCES "public"."invoices"("id","tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_client_id_tenant_id_clients_id_tenant_id_fk" FOREIGN KEY ("client_id","tenant_id") REFERENCES "public"."clients"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_series_id_tenant_id_invoice_series_id_tenant_id_fk" FOREIGN KEY ("series_id","tenant_id") REFERENCES "public"."invoice_series"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invoice_lines_invoice_id_idx" ON "invoice_lines" USING btree ("invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_lines_invoice_position_unique" ON "invoice_lines" USING btree ("invoice_id","position");--> statement-breakpoint
CREATE INDEX "invoice_series_tenant_id_idx" ON "invoice_series" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_series_tenant_name_unique" ON "invoice_series" USING btree ("tenant_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_series_one_default_per_tenant" ON "invoice_series" USING btree ("tenant_id") WHERE is_default;--> statement-breakpoint
CREATE INDEX "invoices_tenant_id_idx" ON "invoices" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "invoices_client_id_idx" ON "invoices" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "invoices_tenant_issue_date_idx" ON "invoices" USING btree ("tenant_id","issue_date");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_tenant_kind_number_unique" ON "invoices" USING btree ("tenant_id","kind","number");--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_vat_status_valid" CHECK (vat_status in ('active', 'exempt'));--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_vat_exemption_consistent" CHECK ((vat_status = 'exempt' and coalesce(length(btrim(vat_exemption_basis)), 0) between 1 and 500)
        or (vat_status <> 'exempt' and vat_exemption_basis is null));