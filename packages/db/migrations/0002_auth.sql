-- Logowanie: dane uwierzytelniające i wąskie funkcje SECURITY DEFINER.
-- Migracja pisana ręcznie. Wymaga wcześniejszego `pnpm db:setup-roles` (rola cleanflow_auth,
-- schemat auth, uprawnienia domyślne).
--
-- Dlaczego tak:
-- * Przy logowaniu znamy tylko e-mail – firma (kontekst RLS) nie jest jeszcze ustalona.
--   Zamiast wyłączać RLS, trzy wąskie funkcje działają z uprawnieniami roli cleanflow_auth
--   (NOLOGIN + BYPASSRLS). Aplikacja (app) może je tylko WYWOŁAĆ.
-- * Hasła leżą w osobnym schemacie `auth`, do którego tabel app nie ma żadnych uprawnień.
--   Tabeli nie ma w schemacie Drizzle – kod aplikacji nie może się do niej nawet odwołać.
-- * Każda funkcja ma `SET search_path = ''` i pełne nazwy obiektów – nie da się jej
--   „podstawić” własnej tabeli lub funkcji o tej samej nazwie.

CREATE SCHEMA IF NOT EXISTS auth;
--> statement-breakpoint

CREATE TABLE auth.user_credentials (
  user_id uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  -- Format PHC Argon2id; CHECK chroni przed omyłkowym zapisaniem jawnego hasła.
  password_hash text NOT NULL CHECK (password_hash ~ '^\$argon2id\$'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
-- Obrona w głąb: nawet przy omyłkowo nadanym uprawnieniu brak polityk = 0 wierszy.
ALTER TABLE auth.user_credentials ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE auth.user_credentials FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

-- cleanflow_auth: tylko to, czego potrzebują funkcje poniżej.
GRANT SELECT, INSERT ON public.tenants, public.users, public.memberships TO cleanflow_auth;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON auth.user_credentials TO cleanflow_auth;
--> statement-breakpoint

-- Rejestracja: firma + osoba + członkostwo 'owner' + hasło – atomowo (błąd = nic nie zostaje).
-- ID nadaje aplikacja (UUIDv7), skrót hasła liczy aplikacja (Argon2id).
CREATE FUNCTION auth.register(
  p_tenant_id uuid,
  p_tenant_name text,
  p_nip text,
  p_user_id uuid,
  p_email text,
  p_full_name text,
  p_password_hash text
) RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.tenants (id, name, nip) VALUES (p_tenant_id, p_tenant_name, p_nip);
  INSERT INTO public.users (id, email, full_name) VALUES (p_user_id, p_email, p_full_name);
  INSERT INTO public.memberships (tenant_id, user_id, role) VALUES (p_tenant_id, p_user_id, 'owner');
  INSERT INTO auth.user_credentials (user_id, password_hash) VALUES (p_user_id, p_password_hash);
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.register(uuid, text, text, uuid, text, text, text) FROM PUBLIC;
--> statement-breakpoint
ALTER FUNCTION auth.register(uuid, text, text, uuid, text, text, text) OWNER TO cleanflow_auth;
--> statement-breakpoint

-- Logowanie: skrót hasła WYŁĄCZNIE dla podanego adresu (bez względu na wielkość liter).
-- Weryfikację hasła wykonuje aplikacja. Osoba bez hasła (np. niedokończone zaproszenie) = 0 wierszy.
CREATE FUNCTION auth.login_lookup(p_email text)
  RETURNS TABLE (user_id uuid, password_hash text)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = ''
AS $$
  SELECT u.id, c.password_hash
  FROM public.users u
  JOIN auth.user_credentials c ON c.user_id = u.id
  WHERE lower(u.email) = lower(p_email)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.login_lookup(text) FROM PUBLIC;
--> statement-breakpoint
ALTER FUNCTION auth.login_lookup(text) OWNER TO cleanflow_auth;
--> statement-breakpoint

-- Firmy i role danej osoby – do wyboru firmy po zalogowaniu i przełączania między firmami.
CREATE FUNCTION auth.user_tenants(p_user_id uuid)
  RETURNS TABLE (tenant_id uuid, tenant_name text, role text)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = ''
AS $$
  SELECT m.tenant_id, t.name, m.role
  FROM public.memberships m
  JOIN public.tenants t ON t.id = m.tenant_id
  WHERE m.user_id = p_user_id
  ORDER BY t.name, m.tenant_id
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.user_tenants(uuid) FROM PUBLIC;
--> statement-breakpoint
ALTER FUNCTION auth.user_tenants(uuid) OWNER TO cleanflow_auth;
