import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requireSession } from "@/lib/session";
import { NewClientForm } from "./new-client-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("clients");
  return { title: `${t("new")} – ${t("title")}` };
}

export default async function NewClientPage() {
  const t = await getTranslations("clients");
  await requireSession();
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold">{t("new")}</h1>
      <NewClientForm />
    </div>
  );
}
