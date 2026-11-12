import { createHash, randomBytes } from "node:crypto";
import { HttpStatus, Inject, Injectable, Logger } from "@nestjs/common";
import { withTenant } from "@cleanflow/db";
import {
  type ChangePasswordInput,
  type ForgotPasswordInput,
  LEGAL_DOCUMENTS,
  type LoginInput,
  type RegisterInput,
  type ResetPasswordInput,
} from "@cleanflow/shared";
import { sql } from "drizzle-orm";
import pg from "pg";
import { APP_CONFIG, type AppConfig } from "../config/config.js";
import { DatabaseService } from "../infra/database.service.js";
import { MailService } from "../mail/mail.service.js";
import { fill, mailMessages } from "../mail/messages.js";
import { ApiError, TooManyAttemptsError } from "./errors.js";
import { MfaChallengeStore } from "./mfa.challenge.js";
import { MFA_LOGIN_LIMIT, MfaService, type MfaStatus } from "./mfa.service.js";
import { PasswordService } from "./password.service.js";
import { RateLimiter } from "./rate-limiter.js";
import { SessionStore } from "./session.store.js";

/** Limity prób (okno stałe). */
export const LIMITS = {
  loginPerEmailIp: { limit: 5, windowS: 15 * 60 },
  loginPerIp: { limit: 50, windowS: 15 * 60 },
  registerPerIp: { limit: 10, windowS: 60 * 60 },
  forgotPerEmail: { limit: 3, windowS: 60 * 60 },
  forgotPerIp: { limit: 10, windowS: 60 * 60 },
  resetPerIp: { limit: 10, windowS: 15 * 60 },
  changePerUser: { limit: 5, windowS: 15 * 60 },
} as const;

/** Ważność linku do resetu hasła. */
export const RESET_TOKEN_TTL_MIN = 30;

/** Ścieżki frontendu w linkach e-mail (stałe niezależnie od języka interfejsu). */
export const WEB_PATHS = {
  resetPassword: "/ustaw-haslo",
  forgotPassword: "/nie-pamietam-hasla",
} as const;

export type LoginResult =
  { kind: "session"; token: string; view: SessionView } | { kind: "mfa"; challenge: string };

export interface TenantSummary {
  id: string;
  name: string;
  role: string;
}

export interface SessionView {
  user: { id: string; email: string; fullName: string; locale: string };
  tenant: TenantSummary;
  tenants: TenantSummary[];
  mfa: MfaStatus;
}

/** E-mail w kluczach Valkey tylko jako skrót – bez danych osobowych w pamięci podręcznej. */
const emailKey = (email: string) => createHash("sha256").update(email).digest("hex").slice(0, 32);

/** Skrót tokenu resetu w postaci zapisywanej w bazie (bytea, 32 bajty). */
const sha256 = (token: string) => createHash("sha256").update(token).digest();

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionStore,
    private readonly limiter: RateLimiter,
    private readonly mail: MailService,
    private readonly mfa: MfaService,
    private readonly challenges: MfaChallengeStore,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Wszystkie limity są liczone; blokuje najdłuższy czas oczekiwania spośród przekroczonych. */
  private async enforce(...checks: { key: string; limit: number; windowS: number }[]) {
    const results = await Promise.all(
      checks.map((c) => this.limiter.hit(c.key, c.limit, c.windowS)),
    );
    const blocked = results.filter((r) => !r.allowed);
    if (blocked.length)
      throw new TooManyAttemptsError(Math.max(...blocked.map((r) => r.retryAfterS)));
  }

  async register(input: RegisterInput, ip: string): Promise<{ token: string; view: SessionView }> {
    await this.enforce({ key: `register:ip:${ip}`, ...LIMITS.registerPerIp });

    const passwordHash = await this.passwords.hash(input.password);
    const { rows } = await this.db.pool.query<{ tenant_id: string; user_id: string }>(
      "select uuidv7() as tenant_id, uuidv7() as user_id",
    );
    const ids = rows[0];
    if (!ids) throw new Error("uuidv7() nie zwróciło identyfikatorów");

    try {
      // Wersje regulaminu i polityki prywatności ustala serwer – zapis atomowo z kontem.
      await this.db.pool.query("select auth.register($1, $2, $3, $4, $5, $6, $7, $8, $9)", [
        ids.tenant_id,
        input.companyName,
        input.nip ?? null,
        ids.user_id,
        input.email,
        input.fullName,
        passwordHash,
        LEGAL_DOCUMENTS.terms.version,
        LEGAL_DOCUMENTS.privacy.version,
      ]);
    } catch (e) {
      if (e instanceof pg.DatabaseError && e.code === "23505") {
        if (e.constraint === "users_email_lower_unique") {
          throw new ApiError(HttpStatus.CONFLICT, "auth.email_taken");
        }
        if (e.constraint === "tenants_nip_unique") {
          throw new ApiError(HttpStatus.CONFLICT, "tenant.nip_taken");
        }
      }
      throw e;
    }

    const { token } = await this.sessions.create(ids.user_id, ids.tenant_id);
    return { token, view: await this.view(ids.user_id, ids.tenant_id) };
  }

  /**
   * Logowanie hasłem. Bez 2FA → sesja. Z 2FA → tylko wyzwanie (token do ciasteczka cf_mfa);
   * sesja powstanie dopiero w `completeMfaLogin` po poprawnym kodzie.
   */
  async login(input: LoginInput, ip: string): Promise<LoginResult> {
    const perEmail = `login:email:${emailKey(input.email)}:ip:${ip}`;
    // Limit PRZED Argon2 – zablokowany atakujący nie zużywa też CPU serwera.
    await this.enforce(
      { key: perEmail, ...LIMITS.loginPerEmailIp },
      { key: `login:ip:${ip}`, ...LIMITS.loginPerIp },
    );

    const { rows } = await this.db.pool.query<{ user_id: string; password_hash: string }>(
      "select * from auth.login_lookup($1)",
      [input.email],
    );
    const found = rows[0] ?? null;
    // Dla nieznanego e-maila verify i tak liczy Argon2 (skrót fikcyjny) – ta sama odpowiedź i czas.
    const ok = await this.passwords.verify(found?.password_hash ?? null, input.password);
    if (!found || !ok) throw new ApiError(HttpStatus.UNAUTHORIZED, "auth.invalid_credentials");

    await this.limiter.reset(perEmail);
    await this.upgradeHashIfNeeded(found.user_id, found.password_hash, input.password);
    const tenants = await this.tenants(found.user_id);
    const first = tenants[0];
    if (!first) throw new ApiError(HttpStatus.FORBIDDEN, "auth.no_active_membership");

    if ((await this.mfa.status(found.user_id)).enabled) {
      const challenge = await this.challenges.create({ userId: found.user_id, tenantId: first.id });
      return { kind: "mfa", challenge };
    }

    // Zawsze NOWY token – ewentualny token podrzucony wcześniej ofierze jest bezużyteczny.
    const { token } = await this.sessions.create(found.user_id, first.id);
    return { kind: "session", token, view: await this.view(found.user_id, first.id, tenants) };
  }

  /**
   * Drugi etap logowania: kod z aplikacji albo kod zapasowy. Limity: 5 prób na wyzwanie
   * (potem trzeba podać hasło od nowa) i MFA_LOGIN_LIMIT na osobę.
   */
  async completeMfaLogin(
    challengeToken: string,
    code: string,
  ): Promise<{ token: string; view: SessionView }> {
    const challenge = await this.challenges.attempt(challengeToken);
    if (!challenge) throw new ApiError(HttpStatus.UNAUTHORIZED, "auth.mfa_challenge_expired");
    await this.mfa.verify(challenge.userId, code, MFA_LOGIN_LIMIT);
    // Jedno wyzwanie = najwyżej jedna sesja (równoległe poprawne kody nie dadzą dwóch).
    if (!(await this.challenges.consume(challengeToken))) {
      throw new ApiError(HttpStatus.UNAUTHORIZED, "auth.mfa_challenge_expired");
    }
    const { token } = await this.sessions.create(challenge.userId, challenge.tenantId);
    return { token, view: await this.view(challenge.userId, challenge.tenantId) };
  }

  async switchTenant(token: string, userId: string, tenantId: string): Promise<SessionView> {
    const tenants = await this.tenants(userId);
    if (!tenants.some((t) => t.id === tenantId)) {
      throw new ApiError(HttpStatus.FORBIDDEN, "auth.not_a_member");
    }
    if (!(await this.sessions.setTenant(token, tenantId))) {
      throw new ApiError(HttpStatus.UNAUTHORIZED, "auth.unauthenticated");
    }
    return this.view(userId, tenantId, tenants);
  }

  async logout(token: string): Promise<void> {
    await this.sessions.destroy(token);
  }

  async logoutAll(userId: string): Promise<void> {
    await this.sessions.destroyAllForUser(userId);
  }

  /**
   * Przeliczenie skrótu ze starszymi (słabszymi) parametrami Argon2 – tylko teraz znamy jawne hasło.
   * „Porównaj i zamień”: jeśli w międzyczasie hasło zmieniono inną drogą, nic nie nadpisujemy.
   * Błąd nie może zablokować logowania.
   */
  private async upgradeHashIfNeeded(userId: string, oldHash: string, password: string) {
    if (!this.passwords.needsRehash(oldHash)) return;
    try {
      const newHash = await this.passwords.hash(password);
      await this.db.pool.query("select auth.set_password_hash($1, $2, $3)", [
        userId,
        oldHash,
        newHash,
      ]);
    } catch (e) {
      this.logger.warn(`Nie przeliczono skrótu hasła: ${(e as Error).message}`);
    }
  }

  /**
   * „Nie pamiętam hasła”. Odpowiedź jest zawsze taka sama i natychmiastowa – zapytanie do bazy
   * i wysyłka e-maila dzieją się w tle, więc ani treść, ani czas odpowiedzi nie zdradzają,
   * czy konto istnieje. Limit na e-mail po cichu pomija wysyłkę (ochrona skrzynki ofiary).
   */
  async forgotPassword(input: ForgotPasswordInput, ip: string): Promise<void> {
    await this.enforce({ key: `forgot:ip:${ip}`, ...LIMITS.forgotPerIp });
    const perEmail = await this.limiter.hit(
      `forgot:email:${emailKey(input.email)}`,
      LIMITS.forgotPerEmail.limit,
      LIMITS.forgotPerEmail.windowS,
    );
    if (!perEmail.allowed) return;
    void this.sendResetLink(input.email).catch((e: unknown) => {
      this.logger.error(`Reset hasła – błąd w tle: ${(e as Error).message}`);
    });
  }

  private async sendResetLink(email: string): Promise<void> {
    const token = randomBytes(32).toString("base64url");
    const { rows } = await this.db.pool.query<{ full_name: string; locale: string }>(
      "select full_name, locale from auth.reset_request($1, $2, $3::interval)",
      [email, sha256(token), `${String(RESET_TOKEN_TTL_MIN)} minutes`],
    );
    const user = rows[0];
    if (!user) return; // nieznany adres – nic nie wysyłamy, odpowiedź HTTP była ta sama

    const m = mailMessages(user.locale).passwordReset;
    // Token we fragmencie (#) – przeglądarka nie wysyła go do serwera ani w nagłówku Referer.
    const url = `${this.webUrl(WEB_PATHS.resetPassword)}#token=${token}`;
    await this.mail.send({
      to: email,
      subject: m.subject,
      text: fill(m.text, { name: user.full_name, url, minutes: RESET_TOKEN_TTL_MIN }),
    });
  }

  /** Ustawienie nowego hasła tokenem z e-maila; wylogowuje osobę ze wszystkich urządzeń. */
  async resetPassword(input: ResetPasswordInput, ip: string): Promise<void> {
    await this.enforce({ key: `reset:ip:${ip}`, ...LIMITS.resetPerIp });
    const newHash = await this.passwords.hash(input.password);
    const { rows } = await this.db.pool.query<{ user_id: string | null }>(
      "select auth.reset_consume($1, $2) as user_id",
      [sha256(input.token), newHash],
    );
    const userId = rows[0]?.user_id;
    if (!userId) throw new ApiError(HttpStatus.BAD_REQUEST, "auth.reset_token_invalid");
    await this.sessions.destroyAllForUser(userId);
  }

  /**
   * Zmiana hasła przez zalogowaną osobę. Wymaga obecnego hasła; wylogowuje WSZYSTKIE sesje
   * i zwraca nowy token dla bieżącego urządzenia (stary przestaje działać).
   */
  /**
   * Sprawdza obecne hasło zalogowanej osoby (zmiana hasła, wyłączenie 2FA).
   * Limit prób na osobę – przejęta sesja nie pozwoli zgadywać hasła bez końca.
   */
  async verifyCurrentPassword(
    auth: { userId: string; tenantId: string },
    password: string,
  ): Promise<{ view: SessionView; passwordHash: string }> {
    await this.enforce({ key: `change:user:${auth.userId}`, ...LIMITS.changePerUser });
    const view = await this.view(auth.userId, auth.tenantId);
    const { rows } = await this.db.pool.query<{ user_id: string; password_hash: string }>(
      "select * from auth.login_lookup($1)",
      [view.user.email],
    );
    const current = rows[0];
    const ok = await this.passwords.verify(current?.password_hash ?? null, password);
    if (!current || !ok) throw new ApiError(HttpStatus.UNAUTHORIZED, "auth.invalid_credentials");
    return { view, passwordHash: current.password_hash };
  }

  /**
   * Zmiana hasła przez zalogowaną osobę. Wymaga obecnego hasła; wylogowuje WSZYSTKIE sesje
   * i zwraca nowy token dla bieżącego urządzenia (stary przestaje działać).
   */
  async changePassword(
    auth: { userId: string; tenantId: string },
    input: ChangePasswordInput,
  ): Promise<{ token: string }> {
    const { view, passwordHash } = await this.verifyCurrentPassword(auth, input.currentPassword);

    const newHash = await this.passwords.hash(input.newPassword);
    const changed = await this.db.pool.query<{ ok: boolean }>(
      "select auth.set_password_hash($1, $2, $3) as ok",
      [auth.userId, passwordHash, newHash],
    );
    // Hasło zmienione równolegle inną drogą (np. reset) – nie nadpisujemy, prosimy o ponowienie.
    if (!changed.rows[0]?.ok)
      throw new ApiError(HttpStatus.CONFLICT, "auth.password_changed_concurrently");

    await this.sessions.destroyAllForUser(auth.userId);
    const { token } = await this.sessions.create(auth.userId, auth.tenantId);

    const m = mailMessages(view.user.locale).passwordChanged;
    this.mail.sendInBackground(
      {
        to: view.user.email,
        subject: m.subject,
        text: fill(m.text, {
          name: view.user.fullName,
          url: this.webUrl(WEB_PATHS.forgotPassword),
        }),
      },
      "powiadomienie o zmianie hasła",
    );
    return { token };
  }

  private webUrl(path: string): string {
    return new URL(path, this.config.WEB_APP_URL).toString();
  }

  private async tenants(userId: string): Promise<TenantSummary[]> {
    const { rows } = await this.db.pool.query<{
      tenant_id: string;
      tenant_name: string;
      role: string;
    }>("select * from auth.user_tenants($1)", [userId]);
    return rows.map((r) => ({ id: r.tenant_id, name: r.tenant_name, role: r.role }));
  }

  /** Dane bieżącej sesji. Osoba i firma czytane przez RLS w kontekście aktywnej firmy. */
  async view(userId: string, tenantId: string, tenants?: TenantSummary[]): Promise<SessionView> {
    const all = tenants ?? (await this.tenants(userId));
    const tenant = all.find((t) => t.id === tenantId);
    const user = await withTenant(this.db.db, tenantId, async (tx) => {
      const r = await tx.execute<{ id: string; email: string; full_name: string; locale: string }>(
        sql`select id, email, full_name, locale from users where id = ${userId}`,
      );
      return r.rows[0];
    });
    if (!tenant || !user) throw new ApiError(HttpStatus.UNAUTHORIZED, "auth.unauthenticated");
    return {
      user: { id: user.id, email: user.email, fullName: user.full_name, locale: user.locale },
      tenant,
      tenants: all,
      mfa: await this.mfa.status(userId),
    };
  }
}
