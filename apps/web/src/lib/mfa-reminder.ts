/** Status 2FA z GET /auth/me (podzbiór potrzebny do przypomnień). */
export interface MfaReminderInput {
  enabled: boolean;
  required: boolean;
  deadline: string | null;
  blocked: boolean;
}

export type MfaReminder =
  | { kind: "none" }
  | { kind: "countdown"; deadline: string; daysLeft: number; urgent: boolean }
  | { kind: "blocked" };

const DAY_MS = 86_400_000;
/** Tyle kodów zapasowych lub mniej = podpowiedź „wygeneruj nowe”. */
export const LOW_RECOVERY_CODES = 3;
/** Ostatnie dni przed terminem – baner w kolorze ostrzegawczym. */
export const URGENT_DAYS = 3;

/**
 * Co pokazać właścicielowi z obowiązkiem 2FA. O blokadzie decyduje API (`blocked`) –
 * tu liczymy tylko dni do terminu (w górę: 2,1 dnia to „zostały 3 dni”, nigdy „0 dni”).
 */
export function mfaReminder(mfa: MfaReminderInput, now = Date.now()): MfaReminder {
  if (mfa.blocked) return { kind: "blocked" };
  if (!mfa.required || mfa.enabled || !mfa.deadline) return { kind: "none" };
  const daysLeft = Math.max(1, Math.ceil((new Date(mfa.deadline).getTime() - now) / DAY_MS));
  return { kind: "countdown", deadline: mfa.deadline, daysLeft, urgent: daysLeft <= URGENT_DAYS };
}
