"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Sparkles } from "lucide-react";
import type { FormatType } from "@/db/schema";

export function CreateTournamentForm() {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [gameTitle, setGameTitle] = useState("");
  const [teamCount, setTeamCount] = useState(8);
  const [playersPerTeam, setPlayersPerTeam] = useState(5);
  const [subsPerTeam, setSubsPerTeam] = useState(1);
  const [defaultBestOf, setDefaultBestOf] = useState(3);
  const [formatType, setFormatType] = useState<FormatType>("single_elimination");
  const [rulesText, setRulesText] = useState(
    "1. Check-in closes 15 minutes before start.\n2. Higher seed hosts or picks side.\n3. Upload end-of-game screenshot in case of dispute.",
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
        // ignore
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
      className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-6 shadow-xl"
    >
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-bold text-white">
            Step 1: Configure Tournament
          </h2>
          <p className="text-xs text-slate-400">
            Setting team count &amp; roster size unlocks tailored Excel/CSV template export and import.
          </p>
        </div>
        <Sparkles className="h-5 w-5 text-cyan-400" />
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-xs font-medium text-slate-300">
          Tournament Name
          <input
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Winter Community 5v5 Open"
            className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500"
          />
        </label>

        <label className="text-xs font-medium text-slate-300">
          Game Title
          <input
            required
            value={gameTitle}
            onChange={(e) => setGameTitle(e.target.value)}
            placeholder="e.g. Valorant, CS2, League of Legends, SF6"
            className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500"
          />
        </label>

        <label className="text-xs font-medium text-slate-300">
          Bracket Format (Premade or Custom)
          <select
            value={formatType}
            onChange={(e) => setFormatType(e.target.value as FormatType)}
            className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          >
            <option value="single_elimination">Single Elimination</option>
            <option value="double_elimination">Double Elimination</option>
            <option value="round_robin">Round Robin</option>
            <option value="swiss">Swiss System</option>
            <option value="custom">Custom DAG Routing</option>
          </select>
        </label>

        <label className="text-xs font-medium text-slate-300">
          Default Series Length
          <select
            value={defaultBestOf}
            onChange={(e) => setDefaultBestOf(Number(e.target.value))}
            className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          >
            <option value={1}>Best of 1</option>
            <option value={3}>Best of 3</option>
            <option value={5}>Best of 5</option>
            <option value={7}>Best of 7</option>
          </select>
        </label>

        <label className="text-xs font-medium text-slate-300">
          Number of Teams
          <input
            type="number"
            min={2}
            max={128}
            required
            value={teamCount}
            onChange={(e) => setTeamCount(Number(e.target.value))}
            className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </label>

        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs font-medium text-slate-300">
            Players / Team
            <input
              type="number"
              min={1}
              max={12}
              required
              value={playersPerTeam}
              onChange={(e) => setPlayersPerTeam(Number(e.target.value))}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </label>
          <label className="text-xs font-medium text-slate-300">
            Subs / Team
            <input
              type="number"
              min={0}
              max={6}
              value={subsPerTeam}
              onChange={(e) => setSubsPerTeam(Number(e.target.value))}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </label>
        </div>
      </div>

      <label className="block text-xs font-medium text-slate-300">
        Initial Ruleset
        <textarea
          rows={3}
          value={rulesText}
          onChange={(e) => setRulesText(e.target.value)}
          className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-200"
        />
      </label>

      <button
        type="submit"
        disabled={busy}
        className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-500 px-5 py-3 text-sm font-bold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
      >
        {busy ? "Creating Tournament..." : "Create Tournament & Unlock Roster Import"}
        <ArrowRight className="h-4 w-4" />
      </button>
    </form>
  );
}
