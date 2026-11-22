import { setTimeout as sleep } from "node:timers/promises";

/**
 * Dostęp do Mailpita (lokalna skrzynka testowa) przez jego API – testy czytają prawdziwe e-maile
 * wysłane przez aplikację. Adresy w testach mają unikalną domenę przebiegu, więc testy
 * nie widzą cudzej poczty; `cleanup()` usuwa wiadomości przebiegu.
 */
const BASE = `http://127.0.0.1:${process.env.MAILPIT_UI_PORT ?? "8025"}/api/v1`;

export interface MailSummary {
  ID: string;
  Subject: string;
  To: { Address: string }[];
}

export async function mailsTo(address: string): Promise<MailSummary[]> {
  const res = await fetch(`${BASE}/search?query=${encodeURIComponent(`to:${address}`)}`);
  if (!res.ok) throw new Error(`Mailpit: ${String(res.status)}`);
  const body = (await res.json()) as { messages: MailSummary[] };
  // wyszukiwanie Mailpita dopasowuje fragmenty – zostawiamy tylko dokładny adres
  return body.messages.filter((m) => m.To.some((t) => t.Address === address));
}

export async function mailText(id: string): Promise<string> {
  const res = await fetch(`${BASE}/message/${id}`);
  if (!res.ok) throw new Error(`Mailpit: ${String(res.status)}`);
  return ((await res.json()) as { Text: string }).Text;
}

/**
 * Czeka, aż pod adres dotrze co najmniej `count` wiadomości (wysyłka jest w tle).
 * Limit 10 s, nie 5 s: przy dużym obciążeniu (równoległe testy wszystkich pakietów, hashowanie
 * Argon2) wysyłka w tle potrafiła przekroczyć 5 s i test padał, choć mail dochodził. Pozostaje
 * poniżej `testTimeout` (15 s), więc prawdziwa awaria dalej kończy się czytelnym „Brak e-maila”.
 */
export async function waitForMails(
  address: string,
  count = 1,
  timeoutMs = 10_000,
): Promise<MailSummary[]> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = await mailsTo(address);
    if (found.length >= count) return found;
    if (Date.now() > deadline) {
      throw new Error(
        `Brak e-maila do ${address} (jest ${String(found.length)}, oczekiwano ${String(count)})`,
      );
    }
    await sleep(100);
  }
}

export async function deleteMailsMatching(query: string): Promise<void> {
  const res = await fetch(`${BASE}/search?query=${encodeURIComponent(query)}`);
  const { messages } = (await res.json()) as { messages: MailSummary[] };
  if (!messages.length) return;
  await fetch(`${BASE}/messages`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ IDs: messages.map((m) => m.ID) }),
  });
}
