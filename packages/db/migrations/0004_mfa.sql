-- 2FA (TOTP) i kody zapasowe. Migracja pisana ręcznie (jak 0002_auth.sql, 0003_password.sql).
--
-- * Sekret TOTP jest ZASZYFROWANY przez API (AES-256-GCM, klucz MFA_ENCRYPTION_KEY spoza bazy,
--   AAD = user_id). Hasha nie da się tu użyć – serwer musi znać sekret, by liczyć kody.
--   Baza widzi tylko szyfrogram `v1:<iv>:<dane+tag>`.
-- * Kody zapasowe: HMAC-SHA256 kluczem serwera (kopia bazy bez .env jest bezużyteczna).
-- * Ochrona przed powtórzeniem kodu: `last_used_step` (numer 30-sekundowego okna) rośnie
--   atomowo – ten sam lub starszy kod jest odrzucany, także przy równoczesnych próbach.
-- * Tabele w schemacie `auth`: app nie ma do nich uprawnień, tylko do funkcji poniżej.

CREATE TABLE auth.user_mfa (
  user_id uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  secret_enc text NOT NULL CHECK (secret_enc ~ '^v1:[A-Za-z0-9_-]{16}:[A-Za-z0-9_-]+$'),
  enabled_at timestamptz NOT NULL DEFAULT now(),
  last_used_step bigint NOT NULL CHECK (last_used_step >= 0)
);
--> statement-breakpoint
CREATE TABLE auth.mfa_recovery_codes (
  user_id uuid NOT NULL REFERENCES auth.user_mfa (user_id) ON DELETE CASCADE,
  code_hash bytea NOT NULL CHECK (octet_length(code_hash) = 32),
  used_at timestamptz,
  PRIMARY KEY (user_id, code_hash)
);
--> statement-breakpoint
ALTER TABLE auth.user_mfa ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE auth.user_mfa FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE auth.mfa_recovery_codes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE auth.mfa_recovery_codes FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON auth.user_mfa, auth.mfa_recovery_codes TO cleanflow_auth;
--> statement-breakpoint

-- Stan 2FA bez sekretu – do /auth/me i guarda.
CREATE FUNCTION auth.mfa_status(p_user_id uuid)
  RETURNS TABLE (enabled boolean, recovery_codes_left integer)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM auth.user_mfa m WHERE m.user_id = p_user_id),
         (SELECT count(*)::integer FROM auth.mfa_recovery_codes r
          WHERE r.user_id = p_user_id AND r.used_at IS NULL)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.mfa_status(uuid) FROM PUBLIC;
--> statement-breakpoint
ALTER FUNCTION auth.mfa_status(uuid) OWNER TO cleanflow_auth;
--> statement-breakpoint

-- Zaszyfrowany sekret do weryfikacji kodu (0 wierszy = 2FA wyłączone).
CREATE FUNCTION auth.mfa_get(p_user_id uuid)
  RETURNS TABLE (secret_enc text, last_used_step bigint)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = ''
AS $$
  SELECT m.secret_enc, m.last_used_step FROM auth.user_mfa m WHERE m.user_id = p_user_id
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.mfa_get(uuid) FROM PUBLIC;
--> statement-breakpoint
ALTER FUNCTION auth.mfa_get(uuid) OWNER TO cleanflow_auth;
--> statement-breakpoint

-- Włączenie 2FA: sekret + komplet kodów zapasowych atomowo. `p_step` = okno kodu użytego do
-- potwierdzenia (ten kod nie zadziała drugi raz). false = 2FA było już włączone (nic nie zmienia).
CREATE FUNCTION auth.mfa_enable(
  p_user_id uuid,
  p_secret_enc text,
  p_code_hashes bytea[],
  p_step bigint
) RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
BEGIN
  IF coalesce(cardinality(p_code_hashes), 0) NOT BETWEEN 1 AND 20 THEN
    RAISE EXCEPTION 'mfa_enable: liczba kodów zapasowych spoza zakresu 1–20' USING ERRCODE = '22023';
  END IF;
  INSERT INTO auth.user_mfa (user_id, secret_enc, last_used_step)
  VALUES (p_user_id, p_secret_enc, p_step)
  ON CONFLICT (user_id) DO NOTHING;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  INSERT INTO auth.mfa_recovery_codes (user_id, code_hash)
  SELECT p_user_id, h FROM unnest(p_code_hashes) AS h;
  RETURN true;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.mfa_enable(uuid, text, bytea[], bigint) FROM PUBLIC;
--> statement-breakpoint
ALTER FUNCTION auth.mfa_enable(uuid, text, bytea[], bigint) OWNER TO cleanflow_auth;
--> statement-breakpoint

-- Zużycie okna TOTP: tylko gdy nowsze niż ostatnio użyte („porównaj i zwiększ”, atomowo).
CREATE FUNCTION auth.mfa_use_step(p_user_id uuid, p_step bigint)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
BEGIN
  UPDATE auth.user_mfa m SET last_used_step = p_step
  WHERE m.user_id = p_user_id AND m.last_used_step < p_step;
  RETURN FOUND;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.mfa_use_step(uuid, bigint) FROM PUBLIC;
--> statement-breakpoint
ALTER FUNCTION auth.mfa_use_step(uuid, bigint) OWNER TO cleanflow_auth;
--> statement-breakpoint

-- Jednorazowe użycie kodu zapasowego.
CREATE FUNCTION auth.mfa_use_recovery_code(p_user_id uuid, p_code_hash bytea)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
BEGIN
  UPDATE auth.mfa_recovery_codes r SET used_at = now()
  WHERE r.user_id = p_user_id AND r.code_hash = p_code_hash AND r.used_at IS NULL;
  RETURN FOUND;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.mfa_use_recovery_code(uuid, bytea) FROM PUBLIC;
--> statement-breakpoint
ALTER FUNCTION auth.mfa_use_recovery_code(uuid, bytea) OWNER TO cleanflow_auth;
--> statement-breakpoint

-- Nowy komplet kodów zapasowych (stare przestają działać). false = 2FA wyłączone.
CREATE FUNCTION auth.mfa_replace_recovery_codes(p_user_id uuid, p_code_hashes bytea[])
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
BEGIN
  IF coalesce(cardinality(p_code_hashes), 0) NOT BETWEEN 1 AND 20 THEN
    RAISE EXCEPTION 'mfa_replace_recovery_codes: liczba kodów spoza zakresu 1–20'
      USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM auth.user_mfa m WHERE m.user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  DELETE FROM auth.mfa_recovery_codes r WHERE r.user_id = p_user_id;
  INSERT INTO auth.mfa_recovery_codes (user_id, code_hash)
  SELECT p_user_id, h FROM unnest(p_code_hashes) AS h;
  RETURN true;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.mfa_replace_recovery_codes(uuid, bytea[]) FROM PUBLIC;
--> statement-breakpoint
ALTER FUNCTION auth.mfa_replace_recovery_codes(uuid, bytea[]) OWNER TO cleanflow_auth;
--> statement-breakpoint

-- Wyłączenie 2FA: sekret i kody znikają (kody kaskadowo). false = było wyłączone.
CREATE FUNCTION auth.mfa_disable(p_user_id uuid)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
BEGIN
  DELETE FROM auth.user_mfa m WHERE m.user_id = p_user_id;
  RETURN FOUND;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.mfa_disable(uuid) FROM PUBLIC;
--> statement-breakpoint
ALTER FUNCTION auth.mfa_disable(uuid) OWNER TO cleanflow_auth;
