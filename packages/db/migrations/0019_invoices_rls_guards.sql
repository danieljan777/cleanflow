-- Faktury (Etap 3, krok 11b), część 2: izolacja firm (RLS) i ochrona wystawionych faktur triggerami.
-- Część 1 (tabele) jest w 0018_invoices.sql. Wzorzec RLS jak w migracjach clients/jobs (0008, 0015).

-- 1. RLS -----------------------------------------------------------------------------------------
ALTER TABLE invoice_series ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE invoice_series FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY invoice_series_tenant ON invoice_series FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());
--> statement-breakpoint
ALTER TABLE invoice_number_counters ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE invoice_number_counters FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY invoice_number_counters_tenant ON invoice_number_counters FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());
--> statement-breakpoint
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE invoices FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY invoices_tenant ON invoices FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());
--> statement-breakpoint
ALTER TABLE invoice_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE invoice_lines FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY invoice_lines_tenant ON invoice_lines FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());
--> statement-breakpoint
ALTER TABLE invoice_vat_summary ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE invoice_vat_summary FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY invoice_vat_summary_tenant ON invoice_vat_summary FOR ALL
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());
--> statement-breakpoint

-- 2. Niezmienność wystawionej faktury ---------------------------------------------------------------
-- Wystawiona faktura (status 'issued') jest dokumentem księgowym: nie wolno jej zmienić ani usunąć, tak samo
-- jak jej pozycji i podsumowania VAT. Poprawia się ją fakturą korygującą (krok 11c-2). Ochrona jest w bazie,
-- żeby nie zależała od tego, czy każdy kod aplikacji o niej pamięta. Trigger dla faktur kasuje też drogę na skróty:
-- faktura powstaje wyłącznie jako szkic, a przejście szkic → wystawiona jest walidowane (spójność sum).
-- Kody błędów: restrict_violation (23001) – zmiana/usunięcie wystawionej; check_violation (23514) – niespójne dane.
CREATE FUNCTION invoices_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  line_count integer;
  lines_net bigint;
  summary_net bigint;
  summary_vat bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'Faktura musi powstać jako szkic'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'invoices_insert_as_draft';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'issued' THEN
    RAISE EXCEPTION 'Wystawiona faktura jest niezmienna (zmiana i usunięcie są zabronione)'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'invoices_issued_immutable';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  -- UPDATE szkicu. Przejście na 'issued' wymaga spójnych danych.
  IF NEW.status = 'issued' THEN
    SELECT count(*), coalesce(sum(net_cents), 0) INTO line_count, lines_net
      FROM invoice_lines WHERE invoice_id = NEW.id;
    IF line_count = 0 THEN
      RAISE EXCEPTION 'Faktura bez pozycji nie może zostać wystawiona'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'invoices_issue_needs_lines';
    END IF;
    IF lines_net <> NEW.total_net_cents THEN
      RAISE EXCEPTION 'Suma netto faktury (%) różni się od sumy pozycji (%)', NEW.total_net_cents, lines_net
        USING ERRCODE = 'check_violation', CONSTRAINT = 'invoices_issue_totals_match_lines';
    END IF;

    -- Podsumowanie VAT: te same stawki i te same sumy netto co w pozycjach.
    IF EXISTS (
      SELECT 1
      FROM (SELECT vat_rate AS rate, sum(net_cents) AS net
              FROM invoice_lines WHERE invoice_id = NEW.id GROUP BY vat_rate) l
      FULL JOIN (SELECT rate, net_cents FROM invoice_vat_summary WHERE invoice_id = NEW.id) s
        ON s.rate = l.rate
      WHERE l.rate IS NULL OR s.rate IS NULL OR l.net <> s.net_cents
    ) THEN
      RAISE EXCEPTION 'Podsumowanie VAT nie zgadza się z pozycjami faktury'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'invoices_issue_summary_matches_lines';
    END IF;

    SELECT coalesce(sum(net_cents), 0), coalesce(sum(vat_cents), 0) INTO summary_net, summary_vat
      FROM invoice_vat_summary WHERE invoice_id = NEW.id;
    IF summary_net <> NEW.total_net_cents OR summary_vat <> NEW.total_vat_cents THEN
      RAISE EXCEPTION 'Sumy faktury nie zgadzają się z podsumowaniem VAT'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'invoices_issue_summary_matches_totals';
    END IF;

    -- Zwolnienie z VAT: sprzedawca zwolniony podmiotowo może użyć wyłącznie stawki 'zw'; każda pozycja 'zw'
    -- wymaga podstawy prawnej (pole P_19A FA(3)).
    IF NEW.seller_vat_status = 'exempt'
       AND EXISTS (SELECT 1 FROM invoice_lines WHERE invoice_id = NEW.id AND vat_rate <> 'zw') THEN
      RAISE EXCEPTION 'Sprzedawca zwolniony z VAT może użyć wyłącznie stawki zw'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'invoices_issue_exempt_only_zw';
    END IF;
    IF NEW.exemption_basis IS NULL
       AND EXISTS (SELECT 1 FROM invoice_lines WHERE invoice_id = NEW.id AND vat_rate = 'zw') THEN
      RAISE EXCEPTION 'Pozycja ze stawką zw wymaga podstawy prawnej zwolnienia'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'invoices_issue_zw_needs_basis';
    END IF;
  END IF;

  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER invoices_guard BEFORE INSERT OR UPDATE OR DELETE ON invoices
  FOR EACH ROW EXECUTE FUNCTION invoices_guard();
--> statement-breakpoint
CREATE FUNCTION invoice_assert_draft(p_invoice_id uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM invoices WHERE id = p_invoice_id AND status = 'issued') THEN
    RAISE EXCEPTION 'Wystawiona faktura jest niezmienna (pozycje i podsumowanie VAT też)'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'invoices_issued_immutable';
  END IF;
END
$$;
--> statement-breakpoint
-- Pozycje i podsumowanie VAT: zmiany tylko, gdy faktura jest szkicem. Dla UPDATE sprawdzamy oba końce
-- (stary i nowy invoice_id), żeby nie dało się „przenieść” pozycji do wystawionej faktury ani z niej.
CREATE FUNCTION invoice_children_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM invoice_assert_draft(NEW.invoice_id);
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM invoice_assert_draft(OLD.invoice_id);
    RETURN OLD;
  END IF;
  PERFORM invoice_assert_draft(OLD.invoice_id);
  PERFORM invoice_assert_draft(NEW.invoice_id);
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER invoice_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON invoice_lines
  FOR EACH ROW EXECUTE FUNCTION invoice_children_guard();
--> statement-breakpoint
CREATE TRIGGER invoice_vat_summary_guard BEFORE INSERT OR UPDATE OR DELETE ON invoice_vat_summary
  FOR EACH ROW EXECUTE FUNCTION invoice_children_guard();
