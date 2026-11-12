"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";

/** Przycisk kopiowania do schowka z potwierdzeniem „Skopiowano” (ogłaszanym czytnikom ekranu). */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const t = useTranslations("security.mfa");
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="rounded-card border border-line px-3 py-1.5 text-sm"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => {
            setCopied(false);
          }, 2000);
        });
      }}
    >
      <span aria-live="polite">{copied ? t("copied") : label}</span>
    </button>
  );
}

/**
 * Kody zapasowe pokazywane JEDEN raz (po włączeniu 2FA lub wygenerowaniu nowych).
 * „Gotowe” dopiero po potwierdzeniu zapisania – bez tego po utracie telefonu nie ma wejścia.
 */
export function RecoveryCodes({
  codes,
  email,
  onDone,
}: {
  codes: string[];
  email: string;
  onDone: () => void;
}) {
  const t = useTranslations("security.mfa");
  const checkId = useId();
  const [saved, setSaved] = useState(false);
  const text = codes.join("\n");

  function download() {
    const blob = new Blob([`${t("fileHeader", { email })}\n${text}\n`], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "cleanflow-kody-zapasowe.txt";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex flex-col gap-4">
      <p data-testid="print-header" className="hidden text-lg font-bold print:block">
        {t("printHeader", { email })}
      </p>
      <h3 className="text-lg font-bold">{t("step3")}</h3>
      <p>{t("codesIntro")}</p>
      <ul
        aria-label={t("codesListLabel")}
        data-testid="recovery-codes"
        className="grid grid-cols-2 gap-2 rounded-card border border-line bg-bg p-4 font-mono text-lg"
      >
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2 print:hidden">
        <CopyButton text={text} label={t("copyAll")} />
        <button
          type="button"
          onClick={download}
          className="rounded-card border border-line px-3 py-1.5 text-sm"
        >
          {t("download")}
        </button>
        <button
          type="button"
          onClick={() => {
            window.print();
          }}
          className="rounded-card border border-line px-3 py-1.5 text-sm"
        >
          {t("print")}
        </button>
      </div>
      <div className="flex items-center gap-2 print:hidden">
        <input
          id={checkId}
          type="checkbox"
          checked={saved}
          onChange={(e) => {
            setSaved(e.currentTarget.checked);
          }}
          className="size-4 accent-accent"
        />
        <label htmlFor={checkId}>{t("saved")}</label>
      </div>
      <button
        type="button"
        disabled={!saved}
        onClick={onDone}
        className="self-start rounded-card bg-accent px-4 py-2.5 font-bold text-accent-ink disabled:opacity-50 print:hidden"
      >
        {t("done")}
      </button>
    </div>
  );
}
