import { createHash } from "node:crypto";
import { HttpStatus, Injectable } from "@nestjs/common";
import { withTenant } from "@cleanflow/db";
import type { LoginInput, RegisterInput } from "@cleanflow/shared";
import { sql } from "drizzle-orm";
import pg from "pg";
import { DatabaseService } from "../infra/database.service.js";
import { ApiError, TooManyAttemptsError } from "./errors.js";
import { PasswordService } from "./password.service.js";
import { RateLimiter } from "./rate-limiter.js";
import { SessionStore } from "./session.store.js";

/** Limity prób (okno stałe). */
export const LIMITS = {
  loginPerEmailIp: { limit: 5, windowS: 15 * 60 },
  loginPerIp: { limit: 50, windowS: 15 * 60 },
  registerPerIp: { limit: 10, windowS: 60 * 60 },
} as const;

export interface TenantSummary {
  id: string;
  name: string;
  role: string;
}

export interface SessionView {
  user: { id: string; email: string; fullName: string; locale: string };
  tenant: TenantSummary;
  tenants: TenantSummary[];
}

/** E-mail w kluczach Valkey tylko jako skrót – bez danych osobowych w pamięci podręcznej. */
const emailKey = (email: string) => createHash("sha256").update(email).digest("hex").slice(0, 32);

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DatabaseService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionStore,
    private readonly limiter: RateLimiter,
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
      await this.db.pool.query("select auth.register($1, $2, $3, $4, $5, $6, $7)", [
        ids.tenant_id,
        input.companyName,
        input.nip ?? null,
        ids.user_id,
        input.email,
        input.fullName,
        passwordHash,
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

  async login(input: LoginInput, ip: string): Promise<{ token: string; view: SessionView }> {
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
    const tenants = await this.tenants(found.user_id);
    const first = tenants[0];
    if (!first) throw new ApiError(HttpStatus.FORBIDDEN, "auth.no_active_membership");

    // Zawsze NOWY token – ewentualny token podrzucony wcześniej ofierze jest bezużyteczny.
    const { token } = await this.sessions.create(found.user_id, first.id);
    return { token, view: await this.view(found.user_id, first.id, tenants) };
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
    };
  }
}
