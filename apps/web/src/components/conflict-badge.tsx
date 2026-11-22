/**
 * Plakietka ostrzeżenia o kolizji ekip (Etap 2, krok 8c-2). Tekst niesie znaczenie, kolor tylko
 * je podkreśla (WCAG 1.4.1); kombinacja kolorów jest ta sama co przy statusie „Do akceptacji”,
 * więc kontrast jest już sprawdzony. Prezentacyjna i bez hooków – działa w komponentach
 * serwerowych (lista, kalendarz), dlatego etykieta przychodzi z zewnątrz.
 */
export function ConflictBadge({ label, title }: { label: string; title?: string }) {
  return (
    <span
      title={title}
      className="inline-block rounded border border-warn bg-warn-soft px-1.5 py-0.5 text-xs font-bold text-warn"
    >
      {label}
    </span>
  );
}
