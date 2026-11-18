CREATE TABLE "client_sites" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"label" text NOT NULL,
	"address" text NOT NULL,
	"access_notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "client_sites_label_length" CHECK (length(btrim(label)) between 1 and 200),
	CONSTRAINT "client_sites_address_length" CHECK (length(btrim(address)) between 1 and 500)
);
--> statement-breakpoint
CREATE TABLE "clients" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"nip" text,
	"email" text,
	"phone" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clients_kind_valid" CHECK (kind in ('individual', 'company')),
	CONSTRAINT "clients_name_length" CHECK (length(btrim(name)) between 1 and 200),
	CONSTRAINT "clients_nip_format" CHECK (nip is null or nip ~ '^[0-9]{10}$'),
	CONSTRAINT "clients_nip_only_company" CHECK (kind = 'company' or nip is null),
	CONSTRAINT "clients_email_format" CHECK (email is null or email ~ '^[^@[:space:]]+@[^@[:space:]]+$')
);
--> statement-breakpoint
CREATE UNIQUE INDEX "clients_tenant_id_id_unique" ON "clients" USING btree ("tenant_id","id");--> statement-breakpoint
ALTER TABLE "client_sites" ADD CONSTRAINT "client_sites_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_sites" ADD CONSTRAINT "client_sites_client_id_tenant_id_clients_id_tenant_id_fk" FOREIGN KEY ("client_id","tenant_id") REFERENCES "public"."clients"("id","tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "client_sites_tenant_id_idx" ON "client_sites" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "client_sites_client_id_idx" ON "client_sites" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "clients_tenant_id_idx" ON "clients" USING btree ("tenant_id");