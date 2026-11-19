CREATE TABLE "services" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"unit" text NOT NULL,
	"base_price_cents" integer NOT NULL,
	"norm_minutes" integer,
	"default_checklist" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "services_unit_valid" CHECK (unit in ('m2', 'godzina', 'sztuka', 'okno')),
	CONSTRAINT "services_name_length" CHECK (length(btrim(name)) between 1 and 200),
	CONSTRAINT "services_base_price_nonnegative" CHECK (base_price_cents >= 0),
	CONSTRAINT "services_norm_minutes_positive" CHECK (norm_minutes is null or norm_minutes > 0)
);
--> statement-breakpoint
ALTER TABLE "services" ADD CONSTRAINT "services_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "services_tenant_id_idx" ON "services" USING btree ("tenant_id");