import { SetMetadata } from "@nestjs/common";

export const IS_PUBLIC = "cleanflow:isPublic";

/**
 * Oznacza endpoint jako dostępny bez logowania. Domyślnie KAŻDY endpoint wymaga sesji
 * (globalny AuthGuard) – zapomniany dekorator oznacza zablokowany endpoint, nie wyciek danych.
 */
export const Public = () => SetMetadata(IS_PUBLIC, true);
