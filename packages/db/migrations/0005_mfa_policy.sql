-- Polityka 2FA: dane potrzebne do obowiązku 2FA dla właściciela (wariant a: 14 dni na włączenie).
-- Migracja pisana ręcznie (jak 0002–0004).
--
-- `owner_since` = najwcześniejsze członkostwo z rolą 'owner' w firmie, która NIE jest kontem demo.
-- NULL = osoba nie jest właścicielem żadnej prawdziwej firmy → 2FA nieobowiązkowe.
-- Funkcja patrzy przez wszystkie firmy osoby, więc działa poza kontekstem RLS (SECURITY DEFINER);
-- zwraca wyłącznie dane tej jednej osoby. Termin (owner_since + N dni) liczy API z konfiguracji.

CREATE FUNCTION auth.mfa_policy(p_user_id uuid)
  RETURNS TABLE (enabled boolean, recovery_codes_left integer, owner_since timestamptz)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = ''
AS $$
  SELECT
    EXISTS (SELECT 1 FROM auth.user_mfa m WHERE m.user_id = p_user_id),
    (SELECT count(*)::integer FROM auth.mfa_recovery_codes r
     WHERE r.user_id = p_user_id AND r.used_at IS NULL),
    (SELECT min(ms.created_at) FROM public.memberships ms
     JOIN public.tenants t ON t.id = ms.tenant_id
     WHERE ms.user_id = p_user_id AND ms.role = 'owner' AND NOT t.is_demo)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.mfa_policy(uuid) FROM PUBLIC;
--> statement-breakpoint
ALTER FUNCTION auth.mfa_policy(uuid) OWNER TO cleanflow_auth;
