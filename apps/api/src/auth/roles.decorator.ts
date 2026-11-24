import { SetMetadata } from "@nestjs/common";
import type { Role } from "@cleanflow/db";

export const ROLES_KEY = "cleanflow:roles";

/**
 * Ogranicza endpoint (lub cały kontroler) do podanych ról z członkostwa w aktywnej firmie.
 * Bez tego dekoratora endpoint jest dostępny dla każdej zalogowanej osoby (stan sprzed kroku 11c-1).
 * Dekorator na metodzie ma pierwszeństwo przed dekoratorem na klasie. Sprawdza go `RolesGuard`.
 */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
