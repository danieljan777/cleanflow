import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";

/**
 * Tymczasowy „pomost” na czas Kroku B (przed dodaniem publicznego landingu w Kroku C).
 * Zalogowany → pulpit. Niezalogowany → logowanie (requireSession robi to samo, co wcześniej
 * robił pulpit pod tym adresem – zachowuje DOKŁADNIE stare zachowanie dla anonimowych).
 */
export default async function RootPage() {
  await requireSession();
  redirect("/pulpit");
}
