import { SetMetadata } from "@nestjs/common";

export const ALLOW_WITHOUT_MFA = "cleanflow:allowWithoutMfa";

/**
 * Endpoint dostępny także dla właściciela, któremu minął termin włączenia 2FA
 * (wariant a). Wyłącznie to, co potrzebne, by 2FA włączyć albo się wylogować.
 */
export const AllowWithoutMfa = () => SetMetadata(ALLOW_WITHOUT_MFA, true);
