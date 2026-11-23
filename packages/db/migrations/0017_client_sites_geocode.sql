ALTER TABLE "client_sites" ADD COLUMN "latitude" double precision;--> statement-breakpoint
ALTER TABLE "client_sites" ADD COLUMN "longitude" double precision;--> statement-breakpoint
ALTER TABLE "client_sites" ADD COLUMN "geocode_accuracy" double precision;--> statement-breakpoint
ALTER TABLE "client_sites" ADD COLUMN "geocode_source" text;--> statement-breakpoint
ALTER TABLE "client_sites" ADD COLUMN "geocoded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "client_sites" ADD CONSTRAINT "client_sites_geocode_complete" CHECK ((latitude is null and longitude is null and geocode_accuracy is null and geocode_source is null and geocoded_at is null)
        or (latitude is not null and longitude is not null and geocode_accuracy is not null and geocode_source is not null and geocoded_at is not null));--> statement-breakpoint
ALTER TABLE "client_sites" ADD CONSTRAINT "client_sites_geocode_range" CHECK (latitude between -90 and 90 and longitude between -180 and 180 and geocode_accuracy between 0 and 1);--> statement-breakpoint
ALTER TABLE "client_sites" ADD CONSTRAINT "client_sites_geocode_source_valid" CHECK (geocode_source in ('gugik-uug'));