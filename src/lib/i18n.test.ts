import { describe, expect, it } from "vitest";
import {
  MESSAGES,
  normalizeLocale,
  SUPPORTED_LOCALES,
  translate,
  type MessageKey,
} from "./i18n";

describe("i18n dictionaries and helpers", () => {
  it("provides non-empty translations for all keys across en, vi, ko, and zh", () => {
    const baseKeys = Object.keys(MESSAGES.en) as MessageKey[];
    expect(baseKeys.length).toBeGreaterThan(50);

    for (const locale of SUPPORTED_LOCALES) {
      for (const key of baseKeys) {
        const value = MESSAGES[locale][key];
        expect(value, `${locale}.${key} should exist`).toBeTruthy();
        expect(value).not.toContain("—");
        expect(value).not.toContain("–");
      }
    }
  });

  it("interpolates variables and normalizes locale codes", () => {
    expect(translate("vi", "teams.summary", { count: 4, max: 8, players: 5, subs: 1 })).toContain("4/8");
    expect(translate("ko", "ffa.saveGame", { game: 2 })).toContain("2");
    expect(translate("zh", "home.teamsCount", { count: 16, size: 5 })).toContain("16");
    expect(normalizeLocale("vi-VN")).toBe("vi");
    expect(normalizeLocale("ko-KR")).toBe("ko");
    expect(normalizeLocale("zh-CN")).toBe("zh");
    expect(normalizeLocale("fr-FR")).toBe("en");
  });
});
