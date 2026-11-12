-- Izolacja danych firm (Row-Level Security).
-- Migracja pisana ręcznie: drizzle-kit nie obsługuje FORCE ROW LEVEL SECURITY,
-- a całe zabezpieczenie ma być w jednym, czytelnym miejscu.
--
-- Zasady:
-- * kontekst firmy ustawia aplikacja per transakcja: set_config('app.tenant_id', <uuid>, true),
-- * brak kontekstu = zero wierszy (nigdy błąd, nigdy wszystkie wiersze),
-- * FORCE: polityki obowiązują także właściciela tabel; omija je wyłącznie superużytkownik,
-- * brak polityki dla danej operacji = operacja nie dotyczy żadnego wiersza.

-- Bieżąca firma z ustawienia sesji. Po zakończeniu transakcji z SET LOCAL zmienna wraca
-- do pustego tekstu (nie do NULL) – nullif zapobiega błędowi rzutowania ''::uuid.
CREATE FUNCTION app_current_tenant() RETURNS uuid
  LANGUAGE sql
  STABLE
  SET search_path = pg_catalog
AS $$
  SELECT nullif(current_setting('app.tenant_id', true), '')::uuid
$$;
--> statement-breakpoint

-- tenants: firma widzi i zmienia wyłącznie siebie; usuwanie firmy to proces administracyjny.
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenants_select ON tenants FOR SELECT
  USING (id = app_current_tenant());
--> statement-breakpoint
-- Rejestracja: aplikacja nadaje nowe ID, ustawia je jako kontekst i dopiero wtedy wstawia wiersz.
CREATE POLICY tenants_insert ON tenants FOR INSERT
  WITH CHECK (id = app_current_tenant());
--> statement-breakpoint
CREATE POLICY tenants_update ON tenants FOR UPDATE
  USING (id = app_current_tenant())
  WITH CHECK (id = app_current_tenant());
--> statement-breakpoint

-- memberships: wszystkie operacje tylko w obrębie bieżącej firmy; WITH CHECK blokuje
-- zarówno wstawienie z cudzym tenant_id, jak i „przeniesienie” wiersza do innej firmy.
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE memberships FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY memberships_tenant ON memberships FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());
--> statement-breakpoint

-- users: osoba jest globalna (może należeć do wielu firm). Firma widzi tylko swoich ludzi.
-- Brak UPDATE/DELETE: firma A nie może zmieniać danych widocznych dla firmy B
-- (edycja profilu przez samą osobę – krok 7; usuwanie danych RODO – osobna ścieżka).
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE users FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY users_select ON users FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM memberships m
    WHERE m.user_id = users.id AND m.tenant_id = app_current_tenant()
  ));
--> statement-breakpoint
-- Dodanie osoby (np. zaproszenie pracownika) – tylko w kontekście jakiejś firmy.
-- Uwaga: INSERT ... RETURNING podlega też polityce SELECT, a nowa osoba nie ma jeszcze
-- członkostwa – dlatego ID nadaje aplikacja, a wiersz wstawia się bez RETURNING.
CREATE POLICY users_insert ON users FOR INSERT
  WITH CHECK (app_current_tenant() IS NOT NULL);
