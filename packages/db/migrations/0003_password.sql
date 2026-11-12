-- Hasła: reset przez e-mail i zmiana hasła. Migracja pisana ręcznie (jak 0002_auth.sql).
--
-- * Tokeny resetu leżą w schemacie `auth` – app nie ma do tabeli żadnych uprawnień,
--   korzysta wyłącznie z funkcji SECURITY DEFINER (właściciel: cleanflow_auth).
-- * W bazie jest tylko SHA-256 tokenu (32 bajty). Sam token istnieje wyłącznie w e-mailu,
--   więc kopia bazy nie pozwala zresetować nikomu hasła.
-- * Token jest jednorazowy, krótkotrwały, a nowe żądanie unieważnia poprzednie.
-- Uwaga: funkcje chronią przed błędami w SQL i przed dostępem do tabel, nie przed przejęciem
-- samej roli app (ta i tak może wywołać każdą funkcję) – dlatego hasło do app jest sekretem.

CREATE TABLE auth.password_reset_tokens (
  token_hash bytea PRIMARY KEY CHECK (octet_length(token_hash) = 32),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  CHECK (expires_at > created_at)
);
--> statement-breakpoint
CREATE INDEX password_reset_tokens_user_id_idx ON auth.password_reset_tokens (user_id);
--> statement-breakpoint
ALTER TABLE auth.password_reset_tokens ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE auth.password_reset_tokens FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON auth.password_reset_tokens TO cleanflow_auth;
--> statement-breakpoint
-- set_password_hash i reset_consume zmieniają hasło (UPDATE już nadany w 0002).

-- Żądanie resetu. Zwraca dane do e-maila albo 0 wierszy (nieznany adres / konto bez hasła) –
-- API odpowiada tak samo w obu przypadkach. Poprzednie tokeny tej osoby są usuwane.
CREATE FUNCTION auth.reset_request(p_email text, p_token_hash bytea, p_ttl interval)
  RETURNS TABLE (user_id uuid, full_name text, locale text)
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_id uuid;
  v_name text;
  v_locale text;
BEGIN
  IF p_ttl <= interval '0' OR p_ttl > interval '1 hour' THEN
    RAISE EXCEPTION 'reset_request: ważność tokenu musi być w przedziale (0, 1 h]'
      USING ERRCODE = '22023';
  END IF;

  SELECT u.id, u.full_name, u.locale INTO v_id, v_name, v_locale
  FROM public.users u
  JOIN auth.user_credentials c ON c.user_id = u.id
  WHERE lower(u.email) = lower(p_email);
  IF NOT FOUND THEN
    RETURN;
  END IF;

  DELETE FROM auth.password_reset_tokens t WHERE t.user_id = v_id;
  INSERT INTO auth.password_reset_tokens (token_hash, user_id, expires_at)
  VALUES (p_token_hash, v_id, now() + p_ttl);

  user_id := v_id;
  full_name := v_name;
  locale := v_locale;
  RETURN NEXT;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.reset_request(text, bytea, interval) FROM PUBLIC;
--> statement-breakpoint
ALTER FUNCTION auth.reset_request(text, bytea, interval) OWNER TO cleanflow_auth;
--> statement-breakpoint

-- Użycie tokenu: atomowo oznacza go jako użyty, ustawia nowe hasło i usuwa pozostałe tokeny.
-- Zwraca user_id albo NULL (token nieznany, użyty lub wygasły). Dwa równoczesne użycia
-- tego samego tokenu: drugie czeka na blokadę wiersza i nie znajduje już nieużytego tokenu.
CREATE FUNCTION auth.reset_consume(p_token_hash bytea, p_new_hash text)
  RETURNS uuid
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_user uuid;
BEGIN
  UPDATE auth.password_reset_tokens t
  SET used_at = now()
  WHERE t.token_hash = p_token_hash AND t.used_at IS NULL AND t.expires_at > now()
  RETURNING t.user_id INTO v_user;
  IF v_user IS NULL THEN
    RETURN NULL;
  END IF;

  UPDATE auth.user_credentials c
  SET password_hash = p_new_hash, updated_at = now()
  WHERE c.user_id = v_user;
  DELETE FROM auth.password_reset_tokens t
  WHERE t.user_id = v_user AND t.token_hash <> p_token_hash;
  RETURN v_user;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.reset_consume(bytea, text) FROM PUBLIC;
--> statement-breakpoint
ALTER FUNCTION auth.reset_consume(bytea, text) OWNER TO cleanflow_auth;
--> statement-breakpoint

-- Zmiana skrótu „porównaj i zamień”: tylko gdy obecny skrót jest wciąż tym, który aplikacja
-- zweryfikowała (zmiana hasła przez zalogowanego, przeliczenie skrótu po logowaniu).
-- Zwraca false, gdy w międzyczasie hasło zmieniło się inną drogą.
CREATE FUNCTION auth.set_password_hash(p_user_id uuid, p_old_hash text, p_new_hash text)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
BEGIN
  UPDATE auth.user_credentials c
  SET password_hash = p_new_hash, updated_at = now()
  WHERE c.user_id = p_user_id AND c.password_hash = p_old_hash;
  RETURN FOUND;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.set_password_hash(uuid, text, text) FROM PUBLIC;
--> statement-breakpoint
ALTER FUNCTION auth.set_password_hash(uuid, text, text) OWNER TO cleanflow_auth;
