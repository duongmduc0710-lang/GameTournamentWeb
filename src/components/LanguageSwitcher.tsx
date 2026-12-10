"use client";

import { Globe } from "lucide-react";
import { LOCALE_OPTIONS, normalizeLocale, type Locale } from "@/lib/i18n";
import { useI18n } from "./I18nProvider";

export function LanguageSwitcher() {
  const { locale, setLocale, t } = useI18n();

  return (
    <div className="inline-flex items-center gap-1.5 text-xs text-arena-ink-2">
      <Globe className="h-3.5 w-3.5 text-signal" />
      <select
        aria-label={t("nav.language")}
        value={locale}
        onChange={(e) => setLocale(normalizeLocale(e.target.value) as Locale)}
        className="rounded border border-arena-rule bg-arena-card px-2 py-1 text-xs font-medium text-arena-ink"
      >
        {LOCALE_OPTIONS.map((opt) => (
          <option key={opt.code} value={opt.code}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}
