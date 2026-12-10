"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Check,
  Copy,
  GitBranch,
  History,
  ListOrdered,
  Play,
  Plus,
  Radio,
  Settings,
  Shield,
  Trophy,
  Users,
} from "lucide-react";
import type { BracketSection, FormatType } from "@/db/schema";
import type { TournamentSnapshot } from "@/lib/tournament-service";
import { BracketBoard } from "./BracketBoard";
import { MatchInspectorDrawer } from "./MatchInspectorDrawer";
import { RosterImportPanel } from "./RosterImportPanel";

interface TournamentConsoleProps {
  initialSnapshot: TournamentSnapshot;
  mode: "admin" | "spectator";
  initialToken?: string | null;
}

type TabKey = "bracket" | "teams" | "rules" | "standings" | "audit";

export function TournamentConsole({
  initialSnapshot,
  mode,
  initialToken,
}: TournamentConsoleProps) {
  const [snapshot, setSnapshot] = useState<TournamentSnapshot>(initialSnapshot);
  const [adminToken, setAdminToken] = useState<string | null>(
    initialToken ?? null,
  );
  const [activeTab, setActiveTab] = useState<TabKey>(
    initialSnapshot.matches.length > 0 || mode === "spectator"
      ? "bracket"
      : "teams",
  );
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [copiedKey, setCopiedKey] = useState<"spec" | "admin" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Rules & Config editor state
  const [title, setTitle] = useState(snapshot.tournament.title);
  const [gameTitle, setGameTitle] = useState(snapshot.tournament.gameTitle);
  const [teamCount, setTeamCount] = useState(snapshot.tournament.teamCount);
  const [playersPerTeam, setPlayersPerTeam] = useState(
    snapshot.tournament.playersPerTeam,
  );
  const [subsPerTeam, setSubsPerTeam] = useState(
    snapshot.tournament.subsPerTeam,
  );
  const [defaultBestOf, setDefaultBestOf] = useState(
    snapshot.tournament.defaultBestOf,
  );
  const [formatType, setFormatType] = useState<FormatType>(
    snapshot.tournament.formatType,
  );
  const [rulesText, setRulesText] = useState(snapshot.tournament.rulesText);

  // Add custom match node form
  const [customCode, setCustomCode] = useState("EXTRA-1");
  const [customRound, setCustomRound] = useState(1);
  const [customSection, setCustomSection] = useState<BracketSection>("custom");

  const slug = snapshot.tournament.slug;
  const isAdmin = mode === "admin" && snapshot.isAdmin;

  // Persist or recover token asynchronously from localStorage
  useEffect(() => {
    if (mode !== "admin") return;
    if (initialToken) {
      try {
        localStorage.setItem(`openbracket:token:${slug}`, initialToken);
      } catch {
        // ignore storage restrictions
      }
      return;
    }

    let cancelled = false;
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(`openbracket:token:${slug}`);
    } catch {
      saved = null;
    }
    if (!saved) return;

    fetch(`/api/tournaments/${slug}`, {
      headers: { "x-admin-token": saved },
      cache: "no-store",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: TournamentSnapshot | null) => {
        if (cancelled || !data) return;
        setAdminToken(saved);
        setSnapshot(data);
      })
      .catch(() => {
        // ignore network errors during recovery
      });

    return () => {
      cancelled = true;
    };
  }, [initialToken, mode, slug]);

  const refreshSnapshot = useCallback(
    async (tokenOverride?: string | null) => {
      const tk = tokenOverride !== undefined ? tokenOverride : adminToken;
      const res = await fetch(`/api/tournaments/${slug}`, {
        headers: tk ? { "x-admin-token": tk } : {},
        cache: "no-store",
      });
      if (res.ok) {
        const data = (await res.json()) as TournamentSnapshot;
        setSnapshot(data);
      }
    },
    [adminToken, slug],
  );

  // Real-time SSE live subscription
  useEffect(() => {
    const es = new EventSource(`/api/tournaments/${slug}/events`);
    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);
    es.onmessage = (evt) => {
      try {
        const parsed = JSON.parse(evt.data);
        if (parsed.type && parsed.type !== "connected") {
          refreshSnapshot();
        }
      } catch {
        // ignore keepalive parse
      }
    };
    return () => {
      es.close();
      setSseConnected(false);
    };
  }, [refreshSnapshot, slug]);

  const selectedMatch =
    snapshot.matches.find((m) => m.id === selectedMatchId) ?? null;

  async function handleGenerateBracket() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/tournaments/${slug}/bracket`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(adminToken ? { "x-admin-token": adminToken } : {}),
        },
        body: JSON.stringify({
          action: "generate",
          formatType,
          bestOf: defaultBestOf,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to generate bracket.");
        return;
      }
      setSnapshot(data as TournamentSnapshot);
      setActiveTab("bracket");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setBusy(false);
    }
  }

  async function handleNextSwissRound() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/tournaments/${slug}/bracket`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(adminToken ? { "x-admin-token": adminToken } : {}),
        },
        body: JSON.stringify({ action: "next_swiss_round" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to pair next Swiss round.");
        return;
      }
      setSnapshot(data as TournamentSnapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddCustomMatch(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/tournaments/${slug}/bracket`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(adminToken ? { "x-admin-token": adminToken } : {}),
        },
        body: JSON.stringify({
          action: "add_match",
          code: customCode,
          round: customRound,
          bracketSection: customSection,
          bestOf: defaultBestOf,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to add match.");
        return;
      }
      setSnapshot(data as TournamentSnapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/tournaments/${slug}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(adminToken ? { "x-admin-token": adminToken } : {}),
        },
        body: JSON.stringify({
          title,
          gameTitle,
          teamCount,
          playersPerTeam,
          subsPerTeam,
          defaultBestOf,
          formatType,
          rulesText,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to save settings.");
        return;
      }
      setSnapshot(data as TournamentSnapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setBusy(false);
    }
  }

  function copyShareLink(kind: "spec" | "admin") {
    if (typeof window === "undefined") return;
    const url =
      kind === "spec"
        ? `${window.location.origin}/t/${slug}`
        : `${window.location.origin}/admin/${slug}?token=${encodeURIComponent(adminToken ?? "")}`;
    navigator.clipboard.writeText(url);
    setCopiedKey(kind);
    setTimeout(() => setCopiedKey(null), 2000);
  }

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6">
      {/* Top Bar */}
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/"
              className="text-xs font-medium text-cyan-400 hover:underline"
            >
              &larr; OpenBracket Home
            </Link>
            <span className="text-slate-600">/</span>
            <span className="rounded-full border border-slate-700 bg-slate-800 px-2.5 py-0.5 text-[11px] font-medium uppercase text-slate-300">
              {snapshot.tournament.gameTitle}
            </span>
            <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 text-[11px] font-medium uppercase text-cyan-300">
              {snapshot.tournament.formatType.replace("_", " ")}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                sseConnected
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                  : "border-slate-700 bg-slate-800 text-slate-400"
              }`}
            >
              <Radio className="h-3 w-3" />
              {sseConnected ? "Live Sync" : "Connecting..."}
            </span>
          </div>

          <h1 className="mt-2 text-2xl font-bold tracking-tight text-white">
            {snapshot.tournament.title}
          </h1>
          <p className="mt-1 text-xs text-slate-400">
            {snapshot.teams.length}/{snapshot.tournament.teamCount} teams •{" "}
            {snapshot.tournament.playersPerTeam}v
            {snapshot.tournament.playersPerTeam}
            {snapshot.tournament.subsPerTeam > 0
              ? ` (+${snapshot.tournament.subsPerTeam} subs)`
              : ""}{" "}
            • Default Bo{snapshot.tournament.defaultBestOf} • Timezone:{" "}
            {snapshot.tournament.timezone}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => copyShareLink("spec")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            {copiedKey === "spec" ? (
              <Check className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            Copy Spectator Link
          </button>

          {isAdmin && (
            <button
              type="button"
              onClick={() => copyShareLink("admin")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/20"
            >
              <Shield className="h-3.5 w-3.5" />
              {copiedKey === "admin" ? "Copied Admin URL!" : "Copy Admin Link"}
            </button>
          )}
        </div>
      </div>

      {mode === "admin" && !snapshot.isAdmin && (
        <div className="mb-6 rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-200">
          Admin token missing or invalid. Open this page with the secret{" "}
          <code>?token=...</code> link provided at creation to unlock live editing.
        </div>
      )}

      {error && (
        <div className="mb-4 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
        <div className="flex flex-wrap gap-2">
          {[
            { key: "bracket", label: "Live Bracket", icon: GitBranch },
            {
              key: "teams",
              label: `Teams & Import (${snapshot.teams.length}/${snapshot.tournament.teamCount})`,
              icon: Users,
            },
            { key: "standings", label: "Standings", icon: ListOrdered },
            { key: "rules", label: "Rules & Settings", icon: Settings },
            {
              key: "audit",
              label: `Audit Log (${snapshot.auditLogs.length})`,
              icon: History,
            },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key as TabKey)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition ${
                  active
                    ? "bg-cyan-500 text-slate-950 font-semibold"
                    : "border border-slate-800 bg-slate-900/60 text-slate-300 hover:bg-slate-800"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {isAdmin && activeTab === "bracket" && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || snapshot.teams.length < 2}
              onClick={handleGenerateBracket}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {snapshot.matches.length > 0
                ? "Regenerate Bracket"
                : "Generate Bracket"}
            </button>

            {snapshot.tournament.formatType === "swiss" &&
              snapshot.matches.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleNextSwissRound}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25"
                >
                  <Trophy className="h-3.5 w-3.5" />
                  Pair Next Swiss Round
                </button>
              )}
          </div>
        )}
      </div>

      {/* Tab Content */}
      {activeTab === "bracket" && (
        <div className="space-y-6">
          <BracketBoard
            matches={snapshot.matches}
            teams={snapshot.teams}
            selectedMatchId={selectedMatchId}
            onSelectMatch={(id) => setSelectedMatchId(id)}
            isAdmin={isAdmin}
          />

          {isAdmin && (
            <form
              onSubmit={handleAddCustomMatch}
              className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-800 bg-slate-900/40 p-4"
            >
              <label className="text-xs text-slate-400">
                Custom Match Code
                <input
                  required
                  value={customCode}
                  onChange={(e) => setCustomCode(e.target.value)}
                  className="mt-1 block w-36 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                />
              </label>
              <label className="text-xs text-slate-400">
                Section
                <select
                  value={customSection}
                  onChange={(e) =>
                    setCustomSection(e.target.value as BracketSection)
                  }
                  className="mt-1 block rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                >
                  <option value="custom">Custom</option>
                  <option value="winners">Winners</option>
                  <option value="losers">Losers</option>
                  <option value="grand_final">Finals</option>
                </select>
              </label>
              <label className="text-xs text-slate-400">
                Round
                <input
                  type="number"
                  min={1}
                  max={32}
                  value={customRound}
                  onChange={(e) => setCustomRound(Number(e.target.value))}
                  className="mt-1 block w-20 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                />
              </label>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-cyan-300 hover:bg-slate-700"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Custom Match Node
              </button>
            </form>
          )}
        </div>
      )}

      {activeTab === "teams" && (
        <RosterImportPanel
          snapshot={snapshot}
          adminToken={adminToken}
          onUpdated={setSnapshot}
        />
      )}

      {activeTab === "standings" && (
        <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/50">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 bg-slate-950/60 text-[11px] uppercase text-slate-400">
              <tr>
                <th className="px-4 py-3">Rank</th>
                <th className="px-4 py-3">Team</th>
                <th className="px-4 py-3">W</th>
                <th className="px-4 py-3">L</th>
                <th className="px-4 py-3">D</th>
                <th className="px-4 py-3">Game Diff</th>
                <th className="px-4 py-3">Buchholz</th>
                <th className="px-4 py-3">Points</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {snapshot.standings.map((st, idx) => (
                <tr key={st.teamId}>
                  <td className="px-4 py-3 font-mono text-slate-400">
                    #{idx + 1}
                  </td>
                  <td className="px-4 py-3 font-medium text-slate-100">
                    {st.tag && (
                      <span className="mr-1.5 font-mono text-cyan-400">
                        [{st.tag}]
                      </span>
                    )}
                    {st.name}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-emerald-300">
                    {st.wins}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-rose-300">
                    {st.losses}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-slate-400">
                    {st.draws}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-slate-200">
                    {st.gameDiff > 0 ? `+${st.gameDiff}` : st.gameDiff}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-slate-400">
                    {st.buchholz}
                  </td>
                  <td className="px-4 py-3 font-mono font-bold tabular-nums text-cyan-300">
                    {st.points}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {activeTab === "rules" && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
          {isAdmin ? (
            <form onSubmit={handleSaveConfig} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="text-xs text-slate-400">
                  Tournament Title
                  <input
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                  />
                </label>
                <label className="text-xs text-slate-400">
                  Game Title
                  <input
                    required
                    value={gameTitle}
                    onChange={(e) => setGameTitle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                  />
                </label>
                <label className="text-xs text-slate-400">
                  Number of Teams
                  <input
                    type="number"
                    min={2}
                    max={128}
                    value={teamCount}
                    onChange={(e) => setTeamCount(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                  />
                </label>
                <label className="text-xs text-slate-400">
                  Players per Team
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={playersPerTeam}
                    onChange={(e) => setPlayersPerTeam(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                  />
                </label>
                <label className="text-xs text-slate-400">
                  Substitutes per Team
                  <input
                    type="number"
                    min={0}
                    max={6}
                    value={subsPerTeam}
                    onChange={(e) => setSubsPerTeam(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                  />
                </label>
                <label className="text-xs text-slate-400">
                  Bracket Format
                  <select
                    value={formatType}
                    onChange={(e) => setFormatType(e.target.value as FormatType)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                  >
                    <option value="single_elimination">
                      Single Elimination
                    </option>
                    <option value="double_elimination">
                      Double Elimination
                    </option>
                    <option value="round_robin">Round Robin</option>
                    <option value="swiss">Swiss System</option>
                    <option value="custom">Custom DAG</option>
                  </select>
                </label>
                <label className="text-xs text-slate-400">
                  Default Series (Best-Of)
                  <select
                    value={defaultBestOf}
                    onChange={(e) => setDefaultBestOf(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                  >
                    <option value={1}>Best of 1</option>
                    <option value={3}>Best of 3</option>
                    <option value={5}>Best of 5</option>
                    <option value={7}>Best of 7</option>
                  </select>
                </label>
              </div>

              <label className="block text-xs text-slate-400">
                Tournament Rulebook (editable live anytime)
                <textarea
                  rows={6}
                  value={rulesText}
                  onChange={(e) => setRulesText(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                />
              </label>

              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
              >
                Save Settings &amp; Rules Live
              </button>
            </form>
          ) : (
            <div className="space-y-3 text-sm text-slate-300">
              <h3 className="font-semibold text-white">Tournament Rules</h3>
              <p className="whitespace-pre-wrap text-slate-300">
                {snapshot.tournament.rulesText ||
                  "No custom rulebook text provided."}
              </p>
            </div>
          )}
        </div>
      )}

      {activeTab === "audit" && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4">
          <div className="space-y-2">
            {snapshot.auditLogs.map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-slate-950/60 px-3 py-2 text-xs"
              >
                <div>
                  <span className="mr-2 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
                    {log.action}
                  </span>
                  <span className="text-slate-200">{log.summary}</span>
                </div>
                <span className="font-mono text-[11px] text-slate-500">
                  {new Date(log.createdAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {selectedMatch && (
        <MatchInspectorDrawer
          key={`${selectedMatch.id}:${selectedMatch.updatedAt}`}
          slug={slug}
          adminToken={adminToken}
          isAdmin={isAdmin}
          match={selectedMatch}
          allMatches={snapshot.matches}
          teams={snapshot.teams}
          onClose={() => setSelectedMatchId(null)}
          onUpdated={setSnapshot}
        />
      )}
    </div>
  );
}
