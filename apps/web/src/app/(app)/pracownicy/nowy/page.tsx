import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requireSession } from "@/lib/session";
import { NewEmployeeForm } from "./new-employee-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("employees");
  return { title: `${t("new")} – ${t("title")}` };
}

export default async function NewEmployeePage() {
  const t = await getTranslations("employees");
  await requireSession();
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold">{t("new")}</h1>
      <NewEmployeeForm />
    </div>
  );
}
