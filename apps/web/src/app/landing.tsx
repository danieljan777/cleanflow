import Link from "next/link";
import { getTranslations } from "next-intl/server";

const FEATURE_KEYS = ["clients", "services", "employees", "jobs"] as const;
const STEP_KEYS = ["step1", "step2", "step3"] as const;

/** Proste, spójne ikony liniowe (bez zależności) – jedna na kafel funkcji. */
const FEATURE_ICONS: Record<(typeof FEATURE_KEYS)[number], React.ReactNode> = {
  clients: <path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0" />,
  services: (
    <>
      <path d="M3 10.5 10.5 3H19a2 2 0 0 1 2 2v8.5l-7.5 7.5a2 2 0 0 1-2.83 0L3 13.33a2 2 0 0 1 0-2.83Z" />
      <circle cx="15" cy="9" r="1.5" />
    </>
  ),
  employees: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5c1.9.3 3.4 1.9 3.4 3.9s-1.5 3.6-3.4 3.9M21.5 20a6 6 0 0 0-5-5.9" />
    </>
  ),
  jobs: (
    <>
      <rect x="4.5" y="4" width="15" height="17" rx="2" />
      <path d="M9 2.5h6v3H9zM8.5 12.5l2.5 2.5 4.5-4.5" />
    </>
  ),
};

function FeatureIcon({ feature }: { feature: (typeof FEATURE_KEYS)[number] }) {
  return (
    <span className="flex size-11 items-center justify-center rounded-full bg-accent-soft text-accent">
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="size-6"
      >
        {FEATURE_ICONS[feature]}
      </svg>
    </span>
  );
}

/** Statyczny, poglądowy podgląd zlecenia (nie dane rzeczywiste) – jak karta oferty w referencji. */
function PreviewCard({ t }: { t: Awaited<ReturnType<typeof getTranslations<"landing.preview">>> }) {
  const items = [
    { label: t("item1"), done: true },
    { label: t("item2"), done: true },
    { label: t("item3"), done: false },
  ];
  return (
    <div className="w-full max-w-sm rounded-card bg-surface p-6 shadow-card-hover">
      <p className="font-mono text-xs text-ink-muted">{t("ref")}</p>
      <p className="mt-1.5 text-lg font-bold">{t("title")}</p>
      <p className="text-sm text-ink-muted">{t("client")}</p>
      <span className="mt-3 inline-block rounded bg-accent-soft px-2 py-0.5 text-xs font-bold text-accent">
        {t("status")}
      </span>
      <ul className="mt-5 flex flex-col gap-2.5 text-sm">
        {items.map((item) => (
          <li key={item.label} className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className={`flex size-5 shrink-0 items-center justify-center rounded-full text-xs ${
                item.done ? "bg-accent text-accent-ink" : "border border-line text-ink-muted"
              }`}
            >
              {item.done ? "✓" : ""}
            </span>
            <span className={item.done ? "text-ink-muted line-through" : ""}>{item.label}</span>
          </li>
        ))}
      </ul>
      <p className="mt-5 border-t border-line pt-3.5 text-right text-lg font-bold">{t("price")}</p>
    </div>
  );
}

export async function Landing() {
  const t = await getTranslations("landing");
  const ta = await getTranslations("app");
  const tp = await getTranslations("landing.preview");
  const tf = await getTranslations("landing.features");
  const th = await getTranslations("landing.how");

  return (
    <div className="flex flex-col">
      <a
        href="#tresc"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-card focus:bg-surface focus:px-3 focus:py-2"
      >
        {ta("skipToContent")}
      </a>
      <header className="flex items-center justify-between px-5 py-5 md:px-12">
        <span className="font-display text-xl font-extrabold tracking-tight text-accent">
          {t("brand")}
        </span>
        <nav className="flex items-center gap-4">
          <Link href="/logowanie" className="px-2 py-2 font-bold text-ink underline">
            {t("nav.login")}
          </Link>
          <Link
            href="/rejestracja"
            className="rounded-card bg-accent px-5 py-2.5 font-bold text-accent-ink"
          >
            {t("nav.signup")}
          </Link>
        </nav>
      </header>

      <main id="tresc">
        <section className="mx-auto grid max-w-6xl gap-14 px-5 py-14 md:grid-cols-2 md:items-center md:px-12 md:py-28">
          <div className="flex flex-col gap-6">
            <h1 className="text-balance font-display text-4xl font-extrabold tracking-tight md:text-5xl md:leading-[1.08]">
              {t("hero.title")}
            </h1>
            <p className="max-w-md text-lg text-ink-muted">{t("hero.subtitle")}</p>
            <div className="flex flex-wrap gap-3">
              <Link
                href="/rejestracja"
                className="rounded-card bg-accent px-6 py-3.5 font-bold text-accent-ink"
              >
                {t("hero.ctaPrimary")}
              </Link>
              <Link
                href="/logowanie"
                className="rounded-card border border-line px-6 py-3.5 font-bold"
              >
                {t("hero.ctaSecondary")}
              </Link>
            </div>
            <ul className="flex flex-col gap-1.5 text-sm text-ink-muted">
              <li>• {t("hero.bullet1")}</li>
              <li>• {t("hero.bullet2")}</li>
              <li>• {t("hero.bullet3")}</li>
            </ul>
          </div>
          <div className="flex justify-center md:justify-end">
            <PreviewCard t={tp} />
          </div>
        </section>

        <section className="bg-surface px-5 py-16 md:px-12 md:py-24">
          <div className="mx-auto max-w-6xl">
            <h2 className="font-display text-3xl font-extrabold tracking-tight md:text-4xl">
              {t("features.title")}
            </h2>
            <p className="mt-3 text-lg text-ink-muted">{t("features.subtitle")}</p>
            <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {FEATURE_KEYS.map((key) => (
                <div key={key} className="flex flex-col gap-4 rounded-card bg-bg p-6 shadow-card">
                  <FeatureIcon feature={key} />
                  <div>
                    <h3 className="font-bold">{tf(`${key}.title`)}</h3>
                    <p className="mt-1.5 text-sm text-ink-muted">{tf(`${key}.text`)}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="px-5 py-16 text-center md:px-12 md:py-24">
          <div className="mx-auto max-w-4xl">
            <h2 className="font-display text-3xl font-extrabold tracking-tight md:text-4xl">
              {t("how.title")}
            </h2>
            <div className="mt-10 grid gap-5 md:grid-cols-3">
              {STEP_KEYS.map((key, i) => (
                <div
                  key={key}
                  className="flex flex-col items-center gap-4 rounded-card bg-surface p-7 text-left shadow-card md:items-start"
                >
                  <span className="flex size-10 items-center justify-center rounded-full bg-accent text-lg font-bold text-accent-ink">
                    {i + 1}
                  </span>
                  <p className="font-bold">{th(key)}</p>
                </div>
              ))}
            </div>
            <Link
              href="/rejestracja"
              className="mt-12 inline-block rounded-card bg-accent px-7 py-3.5 font-bold text-accent-ink"
            >
              {t("how.cta")}
            </Link>
          </div>
        </section>
      </main>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-7 md:px-12">
        <span className="font-display font-extrabold tracking-tight text-accent">{t("brand")}</span>
        <nav className="flex gap-4 text-sm">
          <Link href="/logowanie" className="underline">
            {t("nav.login")}
          </Link>
          <Link href="/rejestracja" className="underline">
            {t("nav.signup")}
          </Link>
          <Link href="/regulamin" className="underline">
            {t("footer.terms")}
          </Link>
          <Link href="/polityka-prywatnosci" className="underline">
            {t("footer.privacy")}
          </Link>
        </nav>
      </footer>
    </div>
  );
}
