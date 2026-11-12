import { LEGAL_DOCUMENTS } from "@cleanflow/shared";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

/**
 * Dokument prawny (regulamin / polityka prywatności). Na razie wersja robocza – treść
 * przygotuje prawnik; numer wersji jest ten sam, który API zapisuje przy rejestracji.
 */
export async function LegalDocument({ doc }: { doc: keyof typeof LEGAL_DOCUMENTS }) {
  const t = await getTranslations("legal");
  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-4 p-6">
      <h1 className="text-2xl font-bold">{t(`${doc}.title`)}</h1>
      <p
        role="note"
        className="rounded-card border border-warn bg-warn-soft p-3 text-sm font-bold text-warn"
      >
        {t("draft", { version: LEGAL_DOCUMENTS[doc].version })}
      </p>
      <p>{t(`${doc}.body`)}</p>
      <Link href="/rejestracja" className="text-accent underline">
        {t("back")}
      </Link>
    </main>
  );
}
