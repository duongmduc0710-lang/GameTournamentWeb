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
import { FfaLobbyBoard } from "./FfaLobbyBoard";
import { useI18n } from "./I18nProvider";
import { MatchInspectorDrawer } from "./MatchInspectorDrawer";
import { PlayerJoinBar } from "./PlayerJoinBar";
import { RosterImportPanel } from "./RosterImportPanel";

interface TournamentConsoleProps {
  initialSnapshot: TournamentSnapshot;
  mode: "admin" | "spectator";
  initialToken?: string | null;
  initialInviteCode?: string | null;
}

type TabKey = "bracket" | "teams" | "rules" | "standings" | "audit";

export function TournamentConsole({
  initialSnapshot,
  mode,
  initialToken,
  initialInviteCode,
}: TournamentConsoleProps) {
  const { t } = useI18n();
  const [snapshot, setSnapshot] = useState<TournamentSnapshot>(initialSnapshot);
  const [adminToken, setAdminToken] = useState<string | null>(
    initialToken ?? null,
  );
  const [activeTab, setActiveTab] = useState<TabKey>(
    initialSnapshot.matches.length > 0 ||
      initialSnapshot.ffaLobbies.length > 0 ||
      mode === "spectator"
      ? "bracket"
      : "teams",
  );
  const [selectedStageId, setSelectedStageId] = useState<string | null>(null);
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
  const [registrationOpen, setRegistrationOpen] = useState(
    snapshot.tournament.registrationOpen,
  );
  const [checkInOpen, setCheckInOpen] = useState(
    snapshot.tournament.checkInOpen,
  );
  const [allowSelfReport, setAllowSelfReport] = useState(
    snapshot.tournament.allowSelfReport,
  );
  const [rulesText, setRulesText] = useState(snapshot.tournament.rulesText);

  // Add custom match node form
  const [customCode, setCustomCode] = useState("EXTRA-1");
  const [customRound, setCustomRound] = useState(1);
  const [customSection, setCustomSection] = useState<BracketSection>("custom");

  const slug = snapshot.tournament.slug;
  const isAdmin = mode === "admin" && snapshot.isAdmin;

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

  const activeStage =
    snapshot.stages.find((s) => s.id === selectedStageId) ??
    snapshot.stages[snapshot.stages.length - 1] ??
    null;

  const isActiveStageFfa =
    activeStage?.formatType === "ffa_lobbies" ||
    (!activeStage && snapshot.tournament.formatType === "ffa_lobbies");

  const visibleMatches = activeStage
    ? snapshot.matches.filter((m) => m.stageId === activeStage.id)
    : snapshot.matches;

  const visibleLobbies = activeStage
    ? snapshot.ffaLobbies.filter((l) => l.stageId === activeStage.id)
    : snapshot.ffaLobbies;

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
      setSelectedStageId(null);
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
          registrationOpen,
          checkInOpen,
          allowSelfReport,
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

  const liveMatchCount = snapshot.matches.filter(
    (m) => m.status === "live",
  ).length;
  const disputedCount = snapshot.matches.filter(
    (m) => m.status === "disputed",
  ).length;

  return (
    <div className="mx-auto w-full max-w-[1440px] px-4 py-6 sm:px-6">
      {/* Arena Header Banner */}
      <header className="mb-5 rounded border border-arena-rule bg-arena-panel">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-arena-rule px-5 py-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <Link href="/" className="font-semibold text-signal hover:underline">
              OpenBracket Arena
            </Link>
            <span className="text-arena-rule-strong">/</span>
            <span className="font-medium text-arena-ink-2">
              {snapshot.tournament.gameTitle}
            </span>
            <span
              role="status"
              className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-medium ${
                sseConnected
                  ? "border-live/50 bg-live-soft text-live"
                  : "border-arena-rule bg-arena-card text-arena-muted"
              }`}
            >
              <Radio className="h-3 w-3" />
              {sseConnected ? t("console.liveFeed") : t("console.connecting")}
            </span>
            {liveMatchCount > 0 && (
              <span className="rounded bg-signal px-2 py-0.5 text-[11px] font-bold text-signal-ink">
                {t("console.liveNow", { count: liveMatchCount })}
              </span>
            )}
            {disputedCount > 0 && (
              <span className="rounded border border-warn/60 bg-warn-soft px-2 py-0.5 text-[11px] font-semibold text-warn">
                {t("console.disputed", { count: disputedCount })}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => copyShareLink("spec")}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded border border-arena-rule bg-arena-card px-3 py-1.5 text-xs font-medium text-arena-ink-2 hover:bg-arena-elevated"
            >
              {copiedKey === "spec" ? (
                <Check className="h-3.5 w-3.5 text-live" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copiedKey === "spec"
                ? t("console.copiedLink")
                : t("console.shareSpec")}
            </button>

            {isAdmin && (
              <button
                type="button"
                onClick={() => copyShareLink("admin")}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded border border-signal/50 bg-signal-soft px-3 py-1.5 text-xs font-semibold text-signal hover:bg-signal hover:text-signal-ink"
              >
                <Shield className="h-3.5 w-3.5" />
                {copiedKey === "admin"
                  ? t("console.copiedAdmin")
                  : t("console.copyAdmin")}
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-4 px-5 py-4">
          <h1 className="font-display-arena min-w-0 text-3xl text-arena-ink sm:text-4xl">
            {snapshot.tournament.title}
          </h1>

          <dl className="flex flex-wrap gap-6 text-xs">
            <div>
              <dt className="text-arena-muted">{t("console.format")}</dt>
              <dd className="mt-0.5 font-semibold text-arena-ink">
                {t(`format.${snapshot.tournament.formatType}`)}
              </dd>
            </div>
            <div>
              <dt className="text-arena-muted">{t("console.teams")}</dt>
              <dd className="mt-0.5 font-mono font-semibold tabular-nums text-arena-ink">
                {snapshot.teams.length}/{snapshot.tournament.teamCount}
              </dd>
            </div>
            <div>
              <dt className="text-arena-muted">{t("console.roster")}</dt>
              <dd className="mt-0.5 font-semibold tabular-nums text-arena-ink">
                {snapshot.tournament.playersPerTeam}v
                {snapshot.tournament.playersPerTeam}
                {snapshot.tournament.subsPerTeam > 0
                  ? ` +${snapshot.tournament.subsPerTeam}`
                  : ""}
              </dd>
            </div>
            <div>
              <dt className="text-arena-muted">{t("console.series")}</dt>
              <dd className="mt-0.5 font-semibold text-arena-ink">
                Bo{snapshot.tournament.defaultBestOf}
              </dd>
            </div>
            <div>
              <dt className="text-arena-muted">{t("console.timezone")}</dt>
              <dd className="mt-0.5 font-mono text-arena-ink-2">
                {snapshot.tournament.timezone}
              </dd>
            </div>
          </dl>
        </div>
      </header>

      {!isAdmin && (
        <PlayerJoinBar
          snapshot={snapshot}
          initialInviteCode={initialInviteCode}
          onUpdated={setSnapshot}
        />
      )}

      {mode === "admin" && !snapshot.isAdmin && (
        <div className="mb-6 rounded border border-danger/50 bg-danger-soft p-4 text-xs text-arena-ink">
          Admin authorization missing. Sign in as the tournament creator or open
          this page with your secret <code className="font-mono">?token=...</code>{" "}
          link.
        </div>
      )}

      {error && (
        <div className="mb-4 rounded border border-danger/50 bg-danger-soft p-3 text-xs text-arena-ink">
          {error}
        </div>
      )}

      {/* Console Tabs & Primary Bracket Controls */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-arena-rule pb-3">
        <nav aria-label="Tournament views" className="flex flex-wrap gap-2">
          {[
            {
              key: "bracket",
              label: isActiveStageFfa
                ? t("console.tabLobbies")
                : t("console.tabBracket"),
              icon: GitBranch,
            },
            {
              key: "teams",
              label: t("console.tabTeams", {
                current: snapshot.teams.length,
                max: snapshot.tournament.teamCount,
              }),
              icon: Users,
            },
            { key: "standings", label: t("console.tabStandings"), icon: ListOrdered },
            { key: "rules", label: t("console.tabRules"), icon: Settings },
            {
              key: "audit",
              label: t("console.tabAudit", {
                count: snapshot.auditLogs.length,
              }),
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
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded px-3.5 py-2 text-xs font-semibold ${
                  active
                    ? "bg-signal text-signal-ink"
                    : "border border-arena-rule bg-arena-panel text-arena-ink-2 hover:bg-arena-card"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </nav>

        {isAdmin && activeTab === "bracket" && !isActiveStageFfa && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || snapshot.teams.length < 2}
              onClick={handleGenerateBracket}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded bg-live px-3.5 py-2 text-xs font-bold text-live-ink hover:opacity-90 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {snapshot.matches.length > 0
                ? t("console.regenerateBracket")
                : t("console.generateBracket")}
            </button>

            {snapshot.tournament.formatType === "swiss" &&
              snapshot.matches.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleNextSwissRound}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded border border-signal/50 bg-signal-soft px-3 py-2 text-xs font-semibold text-signal hover:bg-signal hover:text-signal-ink"
                >
                  <Trophy className="h-3.5 w-3.5" />
                  {t("console.pairSwiss")}
                </button>
              )}
          </div>
        )}
      </div>

      {/* Stage Switcher when multi-stage */}
      {activeTab === "bracket" && snapshot.stages.length > 1 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {snapshot.stages.map((st) => {
            const active = activeStage?.id === st.id;
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => setSelectedStageId(st.id)}
                className={`rounded px-3 py-1.5 text-xs font-semibold ${
                  active
                    ? "border border-edge-win bg-arena-card text-edge-win"
                    : "border border-arena-rule bg-arena-panel text-arena-muted hover:text-arena-ink"
                }`}
              >
                Stage {st.stageOrder}: {st.name}
              </button>
            );
          })}
        </div>
      )}

      {/* Tab Content */}
      {activeTab === "bracket" && isActiveStageFfa && (
        <FfaLobbyBoard
          snapshot={{ ...snapshot, ffaLobbies: visibleLobbies }}
          adminToken={adminToken}
          isAdmin={isAdmin}
          onUpdated={setSnapshot}
        />
      )}

      {activeTab === "bracket" && !isActiveStageFfa && (
        <div className="space-y-6">
          <BracketBoard
            matches={visibleMatches}
            teams={snapshot.teams}
            selectedMatchId={selectedMatchId}
            onSelectMatch={(id) => setSelectedMatchId(id)}
            isAdmin={isAdmin}
          />

          {isAdmin && (
            <form
              onSubmit={handleAddCustomMatch}
              className="flex flex-wrap items-end gap-3 rounded border border-arena-rule bg-arena-panel p-4"
            >
              <label className="text-xs text-arena-muted">
                {t("console.customMatchCode")}
                <input
                  required
                  value={customCode}
                  onChange={(e) => setCustomCode(e.target.value)}
                  className="mt-1 block w-36 rounded border border-arena-rule bg-arena-card px-2.5 py-1.5 text-xs text-arena-ink"
                />
              </label>
              <label className="text-xs text-arena-muted">
                {t("console.section")}
                <select
                  value={customSection}
                  onChange={(e) =>
                    setCustomSection(e.target.value as BracketSection)
                  }
                  className="mt-1 block rounded border border-arena-rule bg-arena-card px-2.5 py-1.5 text-xs text-arena-ink"
                >
                  <option value="custom">Custom</option>
                  <option value="winners">Winners</option>
                  <option value="losers">Losers</option>
                  <option value="grand_final">Finals</option>
                </select>
              </label>
              <label className="text-xs text-arena-muted">
                {t("console.round")}
                <input
                  type="number"
                  min={1}
                  max={32}
                  value={customRound}
                  onChange={(e) => setCustomRound(Number(e.target.value))}
                  className="mt-1 block w-20 rounded border border-arena-rule bg-arena-card px-2.5 py-1.5 text-xs text-arena-ink"
                />
              </label>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-arena-rule bg-arena-card px-3.5 py-1.5 text-xs font-semibold text-arena-ink hover:border-arena-rule-strong hover:bg-arena-elevated"
              >
                <Plus className="h-3.5 w-3.5" />
                {t("console.addMatchNode")}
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
        <div className="overflow-x-auto rounded border border-arena-rule bg-arena-panel">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-arena-rule bg-arena-card text-arena-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Rank</th>
                <th className="px-4 py-3 font-medium">Team</th>
                <th className="px-4 py-3 font-medium">Wins</th>
                <th className="px-4 py-3 font-medium">Losses</th>
                <th className="px-4 py-3 font-medium">Draws</th>
                <th className="px-4 py-3 font-medium">Game diff</th>
                <th className="px-4 py-3 font-medium">Buchholz</th>
                <th className="px-4 py-3 font-medium">Points</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-arena-rule">
              {snapshot.standings.map((st, idx) => (
                <tr key={st.teamId}>
                  <td className="px-4 py-3 font-mono text-arena-muted">
                    #{idx + 1}
                  </td>
                  <td className="px-4 py-3 font-semibold text-arena-ink">
                    {st.tag && (
                      <span className="mr-1.5 font-display-arena text-sm text-signal">
                        {st.tag}
                      </span>
                    )}
                    {st.name}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-live">
                    {st.wins}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-danger">
                    {st.losses}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-arena-muted">
                    {st.draws}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-arena-ink-2">
                    {st.gameDiff > 0 ? `+${st.gameDiff}` : st.gameDiff}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-arena-muted">
                    {st.buchholz}
                  </td>
                  <td className="px-4 py-3 font-display-arena text-lg tabular-nums text-signal">
                    {st.points}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {activeTab === "rules" && (
        <div className="rounded border border-arena-rule bg-arena-panel p-5">
          {isAdmin ? (
            <form onSubmit={handleSaveConfig} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="text-xs text-arena-muted">
                  Tournament title
                  <input
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="mt-1 w-full rounded border border-arena-rule bg-arena-card px-3 py-2 text-sm text-arena-ink"
                  />
                </label>
                <label className="text-xs text-arena-muted">
                  Game title
                  <input
                    required
                    value={gameTitle}
                    onChange={(e) => setGameTitle(e.target.value)}
                    className="mt-1 w-full rounded border border-arena-rule bg-arena-card px-3 py-2 text-sm text-arena-ink"
                  />
                </label>
                <label className="text-xs text-arena-muted">
                  Number of teams
                  <input
                    type="number"
                    min={2}
                    max={128}
                    value={teamCount}
                    onChange={(e) => setTeamCount(Number(e.target.value))}
                    className="mt-1 w-full rounded border border-arena-rule bg-arena-card px-3 py-2 text-sm text-arena-ink"
                  />
                </label>
                <label className="text-xs text-arena-muted">
                  Players per team
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={playersPerTeam}
                    onChange={(e) => setPlayersPerTeam(Number(e.target.value))}
                    className="mt-1 w-full rounded border border-arena-rule bg-arena-card px-3 py-2 text-sm text-arena-ink"
                  />
                </label>
                <label className="text-xs text-arena-muted">
                  Substitutes per team
                  <input
                    type="number"
                    min={0}
                    max={6}
                    value={subsPerTeam}
                    onChange={(e) => setSubsPerTeam(Number(e.target.value))}
                    className="mt-1 w-full rounded border border-arena-rule bg-arena-card px-3 py-2 text-sm text-arena-ink"
                  />
                </label>
                <label className="text-xs text-arena-muted">
                  Bracket format
                  <select
                    value={formatType}
                    onChange={(e) => setFormatType(e.target.value as FormatType)}
                    className="mt-1 w-full rounded border border-arena-rule bg-arena-card px-3 py-2 text-sm text-arena-ink"
                  >
                    <option value="single_elimination">
                      Single Elimination
                    </option>
                    <option value="double_elimination">
                      Double Elimination
                    </option>
                    <option value="round_robin">Round Robin</option>
                    <option value="swiss">Swiss System</option>
                    <option value="ffa_lobbies">
                      Battle Royale / FFA Lobbies
                    </option>
                    <option value="custom">Custom DAG</option>
                  </select>
                </label>
                <label className="text-xs text-arena-muted">
                  Default series length
                  <select
                    value={defaultBestOf}
                    onChange={(e) => setDefaultBestOf(Number(e.target.value))}
                    className="mt-1 w-full rounded border border-arena-rule bg-arena-card px-3 py-2 text-sm text-arena-ink"
                  >
                    <option value={1}>Best of 1</option>
                    <option value={3}>Best of 3</option>
                    <option value={5}>Best of 5</option>
                    <option value={7}>Best of 7</option>
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap gap-6 border-y border-arena-rule py-3 text-xs text-arena-ink-2">
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={registrationOpen}
                    onChange={(e) => setRegistrationOpen(e.target.checked)}
                  />
                  {t("console.regOpenToggle")}
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={checkInOpen}
                    onChange={(e) => setCheckInOpen(e.target.checked)}
                  />
                  {t("console.checkInToggle")}
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={allowSelfReport}
                    onChange={(e) => setAllowSelfReport(e.target.checked)}
                  />
                  {t("console.selfReportToggle")}
                </label>
              </div>

              <label className="block text-xs text-arena-muted">
                {t("console.rulebook")}
                <textarea
                  rows={6}
                  value={rulesText}
                  onChange={(e) => setRulesText(e.target.value)}
                  className="mt-1 w-full rounded border border-arena-rule bg-arena-card px-3 py-2 text-sm text-arena-ink"
                />
              </label>

              <button
                type="submit"
                disabled={busy}
                className="whitespace-nowrap rounded bg-signal px-4 py-2 text-xs font-bold text-signal-ink hover:bg-signal-hover disabled:opacity-50"
              >
                {t("console.saveSettings")}
              </button>
            </form>
          ) : (
            <div className="space-y-3 text-sm text-arena-ink-2">
              <h3 className="font-display-arena text-xl text-arena-ink">
                {t("console.rulesTitle")}
              </h3>
              <p className="whitespace-pre-wrap text-arena-ink-2">
                {snapshot.tournament.rulesText || t("console.noRules")}
              </p>
            </div>
          )}
        </div>
      )}

      {activeTab === "audit" && (
        <div className="rounded border border-arena-rule bg-arena-panel p-4">
          <div className="space-y-2">
            {snapshot.auditLogs.map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-arena-rule bg-arena-card px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2">
                  <span className="rounded border border-arena-rule bg-arena-panel px-1.5 py-0.5 font-mono text-[11px] text-signal">
                    {log.action}
                  </span>
                  <span className="text-arena-ink-2">{log.summary}</span>
                </div>
                <span className="font-mono text-[11px] text-arena-muted">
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
          allowSelfReport={snapshot.tournament.allowSelfReport}
          myTeamId={snapshot.myTeamId}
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
