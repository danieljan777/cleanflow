CREATE TABLE "employee_documents" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"label" text NOT NULL,
	"expires_at" date NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employee_documents_label_length" CHECK (length(btrim(label)) between 1 and 200)
);
--> statement-breakpoint
CREATE TABLE "employees" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"full_name" text NOT NULL,
	"employment_type" text NOT NULL,
	"rate_type" text NOT NULL,
	"rate_cents" integer NOT NULL,
	"qualifications" text[] DEFAULT '{}'::text[] NOT NULL,
	"languages" text[] DEFAULT '{}'::text[] NOT NULL,
	"phone" text,
	"email" text,
	"active" boolean DEFAULT true NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employees_employment_type_valid" CHECK (employment_type in ('umowa_o_prace', 'zlecenie', 'b2b', 'inne')),
	CONSTRAINT "employees_rate_type_valid" CHECK (rate_type in ('hourly', 'piece')),
	CONSTRAINT "employees_full_name_length" CHECK (length(btrim(full_name)) between 1 and 200),
	CONSTRAINT "employees_rate_nonnegative" CHECK (rate_cents >= 0),
	CONSTRAINT "employees_email_format" CHECK (email is null or email ~ '^[^@[:space:]]+@[^@[:space:]]+$')
);
--> statement-breakpoint
CREATE UNIQUE INDEX "employees_tenant_id_id_unique" ON "employees" USING btree ("tenant_id","id");--> statement-breakpoint
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_employee_id_tenant_id_employees_id_tenant_id_fk" FOREIGN KEY ("employee_id","tenant_id") REFERENCES "public"."employees"("id","tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "employee_documents_tenant_id_idx" ON "employee_documents" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "employee_documents_employee_id_idx" ON "employee_documents" USING btree ("employee_id");--> statement-breakpoint
CREATE INDEX "employees_tenant_id_idx" ON "employees" USING btree ("tenant_id");