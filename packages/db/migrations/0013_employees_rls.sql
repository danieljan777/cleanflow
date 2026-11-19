-- Izolacja firm dla kartotek pracowników (RLS) – ten sam wzorzec co `clients`/`client_sites`
-- (migrations/0008-0009): RLS na dziecku (employee_documents) widzi tylko własny tenant_id,
-- a przynależność dokumentu do pracownika TEJ SAMEJ firmy pilnuje złożony FK w 0012.
ALTER TABLE employees ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE employees FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY employees_tenant ON employees FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());
--> statement-breakpoint
ALTER TABLE employee_documents ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE employee_documents FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY employee_documents_tenant ON employee_documents FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());
