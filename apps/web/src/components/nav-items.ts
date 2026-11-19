/** Pozycje menu głównego. `href: null` = ekran jeszcze nie istnieje (oznaczony „wkrótce”). */
export const NAV_ITEMS = [
  { key: "dashboard", href: "/pulpit" },
  { key: "calendar", href: "/kalendarz" },
  { key: "jobs", href: "/zlecenia" },
  { key: "clients", href: "/klienci" },
  { key: "services", href: "/uslugi" },
  { key: "employees", href: "/pracownicy" },
  { key: "invoices", href: null },
  { key: "settings", href: null },
] as const;

export type NavKey = (typeof NAV_ITEMS)[number]["key"];
