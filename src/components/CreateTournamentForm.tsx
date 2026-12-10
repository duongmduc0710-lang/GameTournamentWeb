"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { FormatType } from "@/db/schema";
import { useI18n } from "./I18nProvider";

export function CreateTournamentForm() {
  const router = useRouter();
  const { t } = useI18n();
  const [title, setTitle] = useState("");
  const [gameTitle, setGameTitle] = useState("");
  const [teamCount, setTeamCount] = useState(8);
  const [playersPerTeam, setPlayersPerTeam] = useState(5);
  const [subsPerTeam, setSubsPerTeam] = useState(1);
  const [defaultBestOf, setDefaultBestOf] = useState(3);
  const [formatType, setFormatType] = useState<FormatType>("single_elimination");
  const [rulesText, setRulesText] = useState(
    "1. Check-in closes 15 minutes before start.\n2. Higher seed hosts or selects side.\n3. Keep end-of-game screenshots for any score review.",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);

    try {
      const tz =
        Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

      const res = await fetch("/api/tournaments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          gameTitle,
          teamCount,
          playersPerTeam,
          subsPerTeam,
          defaultBestOf,
          formatType,
          timezone: tz,
          rulesText,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not create tournament.");
        return;
      }

      try {
        const slug = data.snapshot.tournament.slug;
        localStorage.setItem(`openbracket:token:${slug}`, data.adminToken);
      } catch {
        // ignore storage errors
      }

      router.push(data.adminPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-4 rounded border border-arena-rule bg-arena-panel p-5"
    >
      <div className="border-b border-arena-rule pb-3">
        <h2 className="font-display-arena text-2xl text-arena-ink">
          {t("create.heading")}
        </h2>
        <p className="mt-1 text-xs text-arena-muted">{t("create.subtitle")}</p>
      </div>

      {error && (
        <div className="rounded border border-danger/50 bg-danger-soft p-3 text-xs text-arena-ink">
          {error}
        </div>
      )}

      <div className="grid gap-3.5 sm:grid-cols-2">
        <label className="text-xs font-medium text-arena-ink-2">
          {t("create.name")}
          <input
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t("create.namePlaceholder")}
            className="mt-1.5 w-full rounded border border-arena-rule bg-arena-card px-3 py-2 text-sm text-arena-ink placeholder:text-arena-muted"
          />
        </label>

        <label className="text-xs font-medium text-arena-ink-2">
          {t("create.game")}
          <input
            required
            value={gameTitle}
            onChange={(e) => setGameTitle(e.target.value)}
            placeholder={t("create.gamePlaceholder")}
            className="mt-1.5 w-full rounded border border-arena-rule bg-arena-card px-3 py-2 text-sm text-arena-ink placeholder:text-arena-muted"
          />
        </label>

        <label className="text-xs font-medium text-arena-ink-2">
          {t("create.format")}
          <select
            value={formatType}
            onChange={(e) => setFormatType(e.target.value as FormatType)}
            className="mt-1.5 w-full rounded border border-arena-rule bg-arena-card px-3 py-2 text-sm text-arena-ink"
          >
            <option value="single_elimination">
              {t("format.single_elimination")}
            </option>
            <option value="double_elimination">
              {t("format.double_elimination")}
            </option>
            <option value="round_robin">{t("format.round_robin")}</option>
            <option value="swiss">{t("format.swiss")}</option>
            <option value="ffa_lobbies">{t("format.ffa_lobbies")}</option>
            <option value="custom">{t("format.custom")}</option>
          </select>
        </label>

        <label className="text-xs font-medium text-arena-ink-2">
          {t("create.series")}
          <select
            value={defaultBestOf}
            onChange={(e) => setDefaultBestOf(Number(e.target.value))}
            className="mt-1.5 w-full rounded border border-arena-rule bg-arena-card px-3 py-2 text-sm text-arena-ink"
          >
            <option value={1}>{t("bo.1")}</option>
            <option value={3}>{t("bo.3")}</option>
            <option value={5}>{t("bo.5")}</option>
            <option value={7}>{t("bo.7")}</option>
          </select>
        </label>

        <label className="text-xs font-medium text-arena-ink-2">
          {t("create.teams")}
          <input
            type="number"
            min={2}
            max={128}
            required
            value={teamCount}
            onChange={(e) => setTeamCount(Number(e.target.value))}
            className="mt-1.5 w-full rounded border border-arena-rule bg-arena-card px-3 py-2 text-sm text-arena-ink"
          />
        </label>

        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs font-medium text-arena-ink-2">
            {t("create.players")}
            <input
              type="number"
              min={1}
              max={12}
              required
              value={playersPerTeam}
              onChange={(e) => setPlayersPerTeam(Number(e.target.value))}
              className="mt-1.5 w-full rounded border border-arena-rule bg-arena-card px-3 py-2 text-sm text-arena-ink"
            />
          </label>
          <label className="text-xs font-medium text-arena-ink-2">
            {t("create.subs")}
            <input
              type="number"
              min={0}
              max={6}
              value={subsPerTeam}
              onChange={(e) => setSubsPerTeam(Number(e.target.value))}
              className="mt-1.5 w-full rounded border border-arena-rule bg-arena-card px-3 py-2 text-sm text-arena-ink"
            />
          </label>
        </div>
      </div>

      <label className="block text-xs font-medium text-arena-ink-2">
        {t("create.rules")}
        <textarea
          rows={3}
          value={rulesText}
          onChange={(e) => setRulesText(e.target.value)}
          className="mt-1.5 w-full rounded border border-arena-rule bg-arena-card px-3 py-2 text-xs text-arena-ink"
        />
      </label>

      <button
        type="submit"
        disabled={busy}
        className="w-full whitespace-nowrap rounded bg-signal px-5 py-2.5 text-sm font-bold text-signal-ink hover:bg-signal-hover disabled:opacity-50"
      >
        {busy ? t("create.submitting") : t("create.submit")}
      </button>
    </form>
  );
}
