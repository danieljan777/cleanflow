ALTER TABLE "tenants" ADD COLUMN "address_line1" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "address_line2" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "bank_account" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_address_length" CHECK (length(address_line1) <= 512 and length(address_line2) <= 512);--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_bank_account_format" CHECK (bank_account is null or bank_account ~ '^[0-9]{10,34}$');