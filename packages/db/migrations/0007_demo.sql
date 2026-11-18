-- Krok 10: konto demo. Jedna funkcja obsługuje i pierwsze utworzenie, i reset do znanego
-- stanu (hasło + wyłączone 2FA) – to samo wywołanie służy zasiewowi i czyszczeniu między
-- testerami współdzielonego konta. Reset jest celowo ograniczony do firmy is_demo=true:
-- nawet pomyłka w identyfikatorze w skrypcie wywołującym nie dotknie prawdziwego konta.
CREATE FUNCTION auth.admin_seed_demo_tenant(
  p_tenant_id uuid,
  p_tenant_name text,
  p_user_id uuid,
  p_email text,
  p_full_name text,
  p_password_hash text,
  p_terms_version text,
  p_privacy_version text
) RETURNS text -- 'created' albo 'reset'
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.tenants WHERE id = p_tenant_id) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.tenants WHERE id = p_tenant_id AND is_demo = true
    ) THEN
      RAISE EXCEPTION
        'admin_seed_demo_tenant: firma % nie jest oznaczona jako demo – odmowa resetu',
        p_tenant_id
        USING ERRCODE = '22023';
    END IF;

    UPDATE auth.user_credentials SET password_hash = p_password_hash, updated_at = now()
    WHERE user_id = p_user_id;
    -- Kasuje też kody zapasowe (ON DELETE CASCADE z auth.user_mfa).
    DELETE FROM auth.user_mfa WHERE user_id = p_user_id;
    RETURN 'reset';
  END IF;

  PERFORM auth.register(
    p_tenant_id, p_tenant_name, NULL, p_user_id, p_email, p_full_name,
    p_password_hash, p_terms_version, p_privacy_version
  );
  UPDATE public.tenants SET is_demo = true WHERE id = p_tenant_id;
  RETURN 'created';
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.admin_seed_demo_tenant(uuid, text, uuid, text, text, text, text, text)
  FROM PUBLIC;
--> statement-breakpoint
ALTER FUNCTION auth.admin_seed_demo_tenant(uuid, text, uuid, text, text, text, text, text)
  OWNER TO cleanflow_auth;
--> statement-breakpoint
-- Funkcja powyżej (jako właściciel cleanflow_auth) oznacza firmę jako demo; BYPASSRLS tej roli
-- pomija tylko polityki wierszowe, nie zastępuje uprawnień na kolumnie – stąd wąski GRANT.
GRANT UPDATE (is_demo) ON public.tenants TO cleanflow_auth;
