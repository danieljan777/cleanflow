import "reflect-metadata";
import type { ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { describe, expect, it } from "vitest";
import { ApiError } from "./errors.js";
import { Roles } from "./roles.decorator.js";
import { RolesGuard } from "./roles.guard.js";

class OpenController {
  open() {
    return "ok";
  }
}

class RestrictedController {
  @Roles("owner", "accountant")
  restricted() {
    return "ok";
  }
}

@Roles("owner")
class ClassLevelController {
  inherited() {
    return "ok";
  }

  @Roles("worker")
  overridden() {
    return "ok";
  }
}

const guard = new RolesGuard(new Reflector());

function context(
  controller: { prototype: object },
  method: string,
  auth?: { role: string },
): ExecutionContext {
  const handler = (controller.prototype as Record<string, () => unknown>)[method];
  return {
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => ({ auth }) }),
  } as unknown as ExecutionContext;
}

function denied(fn: () => unknown): { status: number; body: unknown } {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ApiError);
    const err = e as ApiError;
    return { status: err.getStatus(), body: err.getResponse() };
  }
  throw new Error("oczekiwano odmowy dostępu");
}

describe("RolesGuard", () => {
  it("endpoint bez @Roles jest dostępny dla każdego (także bez kontekstu sesji)", () => {
    expect(guard.canActivate(context(OpenController, "open"))).toBe(true);
    expect(guard.canActivate(context(OpenController, "open", { role: "worker" }))).toBe(true);
  });

  it.each(["owner", "accountant"])("rola %s z listy – dostęp", (role) => {
    expect(guard.canActivate(context(RestrictedController, "restricted", { role }))).toBe(true);
  });

  it.each(["manager", "team_leader", "worker", "nieznana", ""])(
    "rola %j spoza listy – 403 auth.forbidden",
    (role) => {
      const r = denied(() =>
        guard.canActivate(context(RestrictedController, "restricted", { role })),
      );
      expect(r).toEqual({ status: 403, body: { code: "auth.forbidden" } });
    },
  );

  it("brak kontekstu sesji przy endpointcie z @Roles – 401 (nigdy domyślny dostęp)", () => {
    const r = denied(() => guard.canActivate(context(RestrictedController, "restricted")));
    expect(r).toEqual({ status: 401, body: { code: "auth.unauthenticated" } });
  });

  it("@Roles na klasie obowiązuje metody bez własnego dekoratora, a dekorator metody ma pierwszeństwo", () => {
    expect(guard.canActivate(context(ClassLevelController, "inherited", { role: "owner" }))).toBe(
      true,
    );
    expect(
      denied(() =>
        guard.canActivate(context(ClassLevelController, "inherited", { role: "worker" })),
      ).status,
    ).toBe(403);
    expect(guard.canActivate(context(ClassLevelController, "overridden", { role: "worker" }))).toBe(
      true,
    );
    expect(
      denied(() =>
        guard.canActivate(context(ClassLevelController, "overridden", { role: "owner" })),
      ).status,
    ).toBe(403);
  });
});
