import { expect, test } from "@playwright/test";
import { createAccount, loginViaApi } from "./support.ts";

/**
 * Regresja infrastruktury e2e: logowanie przez API (`loginViaApi`) nie może zużywać wspólnego
 * limitu prób per IP (50 na 15 min). Wcześniej pełny suite przekraczał ten próg i ostatnie testy
 * dostawały 429 `auth.too_many_attempts` – zależnie od liczby testów, a nie od ich treści.
 * Ten test sam generuje obciążenie większe niż limit, więc wykrywa problem niezależnie od
 * rozmiaru reszty zestawu.
 */
const OVER_THE_LIMIT = 60;

test("loginViaApi nie zużywa wspólnego limitu logowań per IP", async ({ page }) => {
  const a = await createAccount("login-budzet");
  for (let i = 0; i < OVER_THE_LIMIT; i++) {
    await loginViaApi(page, a);
  }
  const me = await page.request.get("/api/auth/me");
  expect(me.status()).toBe(200);
});
