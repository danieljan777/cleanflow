"use client";

import { useEffect, useState } from "react";
import { apiGet } from "./api-client";

export interface Features {
  /** Czy geokodowanie adresów obiektów jest włączone w API (domyślnie nie – adresy to dane osobowe). */
  geocoding: boolean;
}

/**
 * Funkcje zależne od konfiguracji API (`GET /api/features`). Zwraca `null`, dopóki odpowiedź nie
 * dotarła ORAZ gdy zapytanie się nie powiodło – wywołujący traktuje `null` jako „wyłączone”, więc
 * przycisk, który i tak by nie zadziałał, nigdy się nie pojawia i nie znika po chwili.
 * Pobierane po stronie przeglądarki (nie propsem z serwera), żeby stan „wyłączone” dało się
 * przetestować w e2e przez przechwycenie żądania.
 */
export function useFeatures(): Features | null {
  const [features, setFeatures] = useState<Features | null>(null);
  useEffect(() => {
    let alive = true;
    void apiGet<Features>("/features").then((res) => {
      if (alive && res.ok) setFeatures(res.data);
    });
    return () => {
      alive = false;
    };
  }, []);
  return features;
}
