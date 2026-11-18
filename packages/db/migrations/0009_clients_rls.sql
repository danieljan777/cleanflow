-- Izolacja firm dla klientów i obiektów (RLS) – ten sam wzorzec co `memberships`
-- (migrations/0001_rls.sql): jedna polityka FOR ALL, tenant_id z kontekstu sesji.
-- Dodatkowa warstwa (złożony FK w 0008) pilnuje, że client_sites.client_id wskazuje
-- na klienta Z TEJ SAMEJ firmy – RLS sama tego nie sprawdza, bo widzi tylko własny wiersz.
ALTER TABLE clients ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE clients FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY clients_tenant ON clients FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());
--> statement-breakpoint

ALTER TABLE client_sites ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE client_sites FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY client_sites_tenant ON client_sites FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());
