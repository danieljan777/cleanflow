-- Zgody przy rejestracji: regulamin i polityka prywatności (RODO – rozliczalność, art. 5 ust. 2
-- i art. 7 ust. 1: administrator musi umieć WYKAZAĆ, kto, kiedy i którą wersję zaakceptował).
-- Migracja pisana ręcznie (jak 0002–0005).
--
-- * Rejestracja bez obu zgód jest niemożliwa: auth.register dostaje wersje dokumentów jako
--   wymagane parametry i zapisuje je w tej samej transakcji co konto (atomowo).
-- * Wersje ustala serwer (stała w @cleanflow/shared), nie przeglądarka.
-- * Poprzednia 7-argumentowa auth.register jest USUWANA – nie da się jej użyć z pominięciem zgód.

CREATE TABLE auth.terms_acceptances (
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  document text NOT NULL CHECK (document IN ('terms', 'privacy')),
  version text NOT NULL CHECK (version ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[a-z0-9.-]*$'),
  accepted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, document, version)
);
--> statement-breakpoint
ALTER TABLE auth.terms_acceptances ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE auth.terms_acceptances FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT ON auth.terms_acceptances TO cleanflow_auth;
--> statement-breakpoint

DROP FUNCTION auth.register(uuid, text, text, uuid, text, text, text);
--> statement-breakpoint

-- Rejestracja: firma + osoba + członkostwo 'owner' + hasło + OBIE zgody – atomowo.
CREATE FUNCTION auth.register(
  p_tenant_id uuid,
  p_tenant_name text,
  p_nip text,
  p_user_id uuid,
  p_email text,
  p_full_name text,
  p_password_hash text,
  p_terms_version text,
  p_privacy_version text
) RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
BEGIN
  IF p_terms_version IS NULL OR p_privacy_version IS NULL THEN
    RAISE EXCEPTION 'register: wymagana akceptacja regulaminu i polityki prywatności'
      USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.tenants (id, name, nip) VALUES (p_tenant_id, p_tenant_name, p_nip);
  INSERT INTO public.users (id, email, full_name) VALUES (p_user_id, p_email, p_full_name);
  INSERT INTO public.memberships (tenant_id, user_id, role) VALUES (p_tenant_id, p_user_id, 'owner');
  INSERT INTO auth.user_credentials (user_id, password_hash) VALUES (p_user_id, p_password_hash);
  INSERT INTO auth.terms_acceptances (user_id, document, version)
  VALUES (p_user_id, 'terms', p_terms_version), (p_user_id, 'privacy', p_privacy_version);
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.register(uuid, text, text, uuid, text, text, text, text, text) FROM PUBLIC;
--> statement-breakpoint
ALTER FUNCTION auth.register(uuid, text, text, uuid, text, text, text, text, text) OWNER TO cleanflow_auth;
