CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"site_id" uuid,
	"employee_id" uuid,
	"service_id" uuid,
	"status" text DEFAULT 'nowe' NOT NULL,
	"scheduled_at" timestamp with time zone,
	"price_cents" integer NOT NULL,
	"checklist" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "jobs_status_valid" CHECK (status in ('nowe', 'zaplanowane', 'w_drodze', 'w_realizacji', 'do_akceptacji', 'zakonczone', 'rozliczone')),
	CONSTRAINT "jobs_price_nonnegative" CHECK (price_cents >= 0)
);
--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_client_id_tenant_id_clients_id_tenant_id_fk" FOREIGN KEY ("client_id","tenant_id") REFERENCES "public"."clients"("id","tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "jobs_tenant_id_idx" ON "jobs" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "jobs_client_id_idx" ON "jobs" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "jobs_employee_id_idx" ON "jobs" USING btree ("employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "client_sites_tenant_id_id_unique" ON "client_sites" USING btree ("tenant_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "services_tenant_id_id_unique" ON "services" USING btree ("tenant_id","id");