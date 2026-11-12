import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { safeNext } from "@/lib/safe-next";
import { LoginForm } from "./login-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("auth.login");
  return { title: t("title") };
}

type Params = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function LoginPage({ searchParams }: { searchParams: Params }) {
  const t = await getTranslations("auth.login");
  const params = await searchParams;
  const next = safeNext(one(params.dalej));
  const notice =
    one(params.haslo) === "zmienione"
      ? t("passwordChanged")
      : one(params.dalej)
        ? t("sessionExpired")
        : null;
  return <LoginForm next={next} notice={notice} />;
}
