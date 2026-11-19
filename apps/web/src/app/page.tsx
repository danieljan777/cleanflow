import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { getOptionalSession } from "@/lib/session";
import { Landing } from "./landing";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("landing");
  return { title: t("metaTitle") };
}

/**
 * Publiczna strona główna (Krok C). Zalogowany → prosto na pulpit (bez pokazywania landingu
 * komuś, kto już ma konto). Anonimowy → marketingowa strona główna.
 */
export default async function RootPage() {
  const session = await getOptionalSession();
  if (session) redirect("/pulpit");
  return <Landing />;
}
