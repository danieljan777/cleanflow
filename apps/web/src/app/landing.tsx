import Link from "next/link";
import { getTranslations } from "next-intl/server";

const FEATURE_KEYS = ["clients", "services", "employees", "jobs"] as const;
const STEP_KEYS = ["step1", "step2", "step3"] as const;

/** Statyczny, poglądowy podgląd zlecenia (nie dane rzeczywiste) – jak karta oferty w referencji. */
function PreviewCard({ t }: { t: Awaited<ReturnType<typeof getTranslations<"landing.preview">>> }) {
  const items = [
    { label: t("item1"), done: true },
    { label: t("item2"), done: true },
    { label: t("item3"), done: false },
  ];
  return (
    <div className="w-full max-w-sm rounded-card bg-surface p-5 shadow-card">
      <p className="font-mono text-xs text-ink-muted">{t("ref")}</p>
      <p className="mt-1 text-lg font-bold">{t("title")}</p>
      <p className="text-sm text-ink-muted">{t("client")}</p>
      <span className="mt-2 inline-block rounded bg-accent-soft px-2 py-0.5 text-xs font-bold text-accent">
        {t("status")}
      </span>
      <ul className="mt-4 flex flex-col gap-2 text-sm">
        {items.map((item) => (
          <li key={item.label} className="flex items-center gap-2">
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
      <p className="mt-4 border-t border-line pt-3 text-right font-bold">{t("price")}</p>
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
      <header className="flex items-center justify-between px-4 py-4 md:px-10">
        <span className="text-xl font-bold text-accent">{t("brand")}</span>
        <nav className="flex items-center gap-3">
          <Link href="/logowanie" className="px-2 py-2 font-bold text-ink underline">
            {t("nav.login")}
          </Link>
          <Link
            href="/rejestracja"
            className="rounded-card bg-accent px-4 py-2 font-bold text-accent-ink"
          >
            {t("nav.signup")}
          </Link>
        </nav>
      </header>

      <main id="tresc">
        <section className="mx-auto grid max-w-5xl gap-10 px-4 py-10 md:grid-cols-2 md:items-center md:px-10 md:py-20">
          <div className="flex flex-col gap-5">
            <h1 className="text-3xl font-bold md:text-5xl">{t("hero.title")}</h1>
            <p className="text-lg text-ink-muted">{t("hero.subtitle")}</p>
            <div className="flex flex-wrap gap-3">
              <Link
                href="/rejestracja"
                className="rounded-card bg-accent px-5 py-3 font-bold text-accent-ink"
              >
                {t("hero.ctaPrimary")}
              </Link>
              <Link
                href="/logowanie"
                className="rounded-card border border-line px-5 py-3 font-bold"
              >
                {t("hero.ctaSecondary")}
              </Link>
            </div>
            <ul className="flex flex-col gap-1 text-sm text-ink-muted">
              <li>• {t("hero.bullet1")}</li>
              <li>• {t("hero.bullet2")}</li>
              <li>• {t("hero.bullet3")}</li>
            </ul>
          </div>
          <div className="flex justify-center md:justify-end">
            <PreviewCard t={tp} />
          </div>
        </section>

        <section className="bg-surface px-4 py-14 md:px-10">
          <div className="mx-auto max-w-5xl">
            <h2 className="text-2xl font-bold md:text-3xl">{t("features.title")}</h2>
            <p className="mt-2 text-ink-muted">{t("features.subtitle")}</p>
            <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {FEATURE_KEYS.map((key) => (
                <div key={key} className="rounded-card bg-bg p-5 shadow-card">
                  <h3 className="font-bold">{tf(`${key}.title`)}</h3>
                  <p className="mt-1 text-sm text-ink-muted">{tf(`${key}.text`)}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="px-4 py-14 text-center md:px-10">
          <div className="mx-auto max-w-4xl">
            <h2 className="text-2xl font-bold md:text-3xl">{t("how.title")}</h2>
            <div className="mt-8 grid gap-4 md:grid-cols-3">
              {STEP_KEYS.map((key, i) => (
                <div
                  key={key}
                  className="flex flex-col items-center gap-3 rounded-card bg-surface p-6 text-left shadow-card md:items-start"
                >
                  <span className="flex size-9 items-center justify-center rounded-full bg-accent font-bold text-accent-ink">
                    {i + 1}
                  </span>
                  <p className="font-bold">{th(key)}</p>
                </div>
              ))}
            </div>
            <Link
              href="/rejestracja"
              className="mt-10 inline-block rounded-card bg-accent px-6 py-3 font-bold text-accent-ink"
            >
              {t("how.cta")}
            </Link>
          </div>
        </section>
      </main>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-6 md:px-10">
        <span className="font-bold text-accent">{t("brand")}</span>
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
