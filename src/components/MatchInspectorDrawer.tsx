"use client";

import { useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  GitBranch,
  RotateCcw,
  Save,
  ShieldAlert,
  X,
} from "lucide-react";
import type { CascadeConflict } from "@/lib/bracket-engine";
import type {
  MatchWithGames,
  TeamWithMembers,
  TournamentSnapshot,
} from "@/lib/tournament-service";
import type { MatchStatus, SlotSide } from "@/db/schema";
import { useI18n } from "./I18nProvider";

interface MatchInspectorDrawerProps {
  slug: string;
  adminToken: string | null;
  isAdmin: boolean;
  allowSelfReport: boolean;
  myTeamId: string | null;
  match: MatchWithGames;
  allMatches: MatchWithGames[];
  teams: TeamWithMembers[];
  onClose: () => void;
  onUpdated: (snapshot: TournamentSnapshot) => void;
}

export function MatchInspectorDrawer({
  slug,
  adminToken,
  isAdmin,
  allowSelfReport,
  myTeamId,
  match,
  allMatches,
  teams,
  onClose,
  onUpdated,
}: MatchInspectorDrawerProps) {
  const { t } = useI18n();
  const teamA = teams.find((tm) => tm.id === match.sideATeamId);
  const teamB = teams.find((tm) => tm.id === match.sideBTeamId);

  const [sideAScore, setSideAScore] = useState(match.sideAScore);
  const [sideBScore, setSideBScore] = useState(match.sideBScore);
  const [status, setStatus] = useState<MatchStatus>(match.status);
  const [bestOf, setBestOf] = useState(match.bestOf);
  const [ruleOverride, setRuleOverride] = useState(match.ruleOverride ?? "");
  const [matchCode, setMatchCode] = useState(match.code);

  const [winnerNextMatchId, setWinnerNextMatchId] = useState(
    match.winnerNextMatchId ?? "",
  );
  const [winnerNextSlot, setWinnerNextSlot] = useState<SlotSide>(
    match.winnerNextSlot ?? "A",
  );
  const [loserNextMatchId, setLoserNextMatchId] = useState(
    match.loserNextMatchId ?? "",
  );
  const [loserNextSlot, setLoserNextSlot] = useState<SlotSide>(
    match.loserNextSlot ?? "A",
  );

  const [slotAId, setSlotAId] = useState(match.sideATeamId ?? "");
  const [slotBId, setSlotBId] = useState(match.sideBTeamId ?? "");
  const [proofNote, setProofNote] = useState("");
  const [reportNotice, setReportNotice] = useState<string | null>(null);
  const [games, setGames] = useState<
    Array<{
      gameNumber: number;
      mapOrMode: string;
      sideAPoints: number;
      sideBPoints: number;
      winnerSide: "A" | "B" | "draw" | null;
      notes: string;
    }>
  >(() =>
    [...match.games]
      .sort((a, b) => a.gameNumber - b.gameNumber)
      .map((g) => ({
        gameNumber: g.gameNumber,
        mapOrMode: g.mapOrMode ?? "",
        sideAPoints: g.sideAPoints,
        sideBPoints: g.sideBPoints,
        winnerSide: g.winnerSide ?? null,
        notes: g.notes ?? "",
      })),
  );

  function updateGamesList(
    nextGames: Array<{
      gameNumber: number;
      mapOrMode: string;
      sideAPoints: number;
      sideBPoints: number;
      winnerSide: "A" | "B" | "draw" | null;
      notes: string;
    }>,
  ) {
    setGames(nextGames);
    const hasWinners = nextGames.some(
      (g) => g.winnerSide === "A" || g.winnerSide === "B",
    );
    if (hasWinners) {
      setSideAScore(nextGames.filter((g) => g.winnerSide === "A").length);
      setSideBScore(nextGames.filter((g) => g.winnerSide === "B").length);
    }
  }

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingConflict, setPendingConflict] = useState<{
    conflicts: CascadeConflict[];
    retryPayload: Record<string, unknown>;
  } | null>(null);

  async function sendMutation(payload: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/tournaments/${slug}/matches/${match.id}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            ...(adminToken ? { "x-admin-token": adminToken } : {}),
          },
          body: JSON.stringify(payload),
        },
      );
      const data = await res.json();
      if (res.status === 409 && data.conflicts) {
        setPendingConflict({
          conflicts: data.conflicts,
          retryPayload: { ...payload, forceCascade: true },
        });
        return;
      }
      if (!res.ok) {
        setError(data.error ?? "Failed to update match.");
        return;
      }
      setPendingConflict(null);
      onUpdated(data as TournamentSnapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setBusy(false);
    }
  }

  const otherMatches = allMatches.filter((m) => m.id !== match.id);
  const canParticipantReport =
    !isAdmin &&
    allowSelfReport &&
    myTeamId !== null &&
    (myTeamId === match.sideATeamId || myTeamId === match.sideBTeamId) &&
    (match.status === "ready" ||
      match.status === "live" ||
      match.status === "disputed");

  async function submitPlayerReport(dispute: boolean) {
    setBusy(true);
    setError(null);
    setReportNotice(null);
    try {
      const res = await fetch(
        `/api/tournaments/${slug}/matches/${match.id}/report`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sideAScore,
            sideBScore,
            proofNote: proofNote.trim(),
            dispute,
          }),
        },
      );
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to submit report.");
        return;
      }
      setReportNotice(
        dispute
          ? "Dispute flagged for tournament admin."
          : "Score report submitted. Waiting for opponent or admin.",
      );
      onUpdated(data as TournamentSnapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-y-0 right-0 z-50 flex w-full max-w-lg flex-col border-l border-arena-rule-strong bg-arena-panel">
      <div className="flex items-center justify-between border-b border-arena-rule px-5 py-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-display-arena text-2xl text-signal">
              {match.code}
            </span>
            <span className="rounded border border-arena-rule bg-arena-card px-2 py-0.5 text-xs font-medium text-arena-ink-2">
              Round {match.round}, Bo{match.bestOf}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-arena-muted">
            {teamA ? teamA.name : "TBD"} vs {teamB ? teamB.name : "TBD"}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close match inspector"
          className="rounded border border-arena-rule bg-arena-card p-1.5 text-arena-ink-2 hover:bg-arena-elevated"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-5">
        {error && (
          <div className="rounded border border-danger/50 bg-danger-soft p-3 text-xs text-arena-ink">
            {error}
          </div>
        )}

        {pendingConflict && (
          <div className="rounded border border-warn/60 bg-warn-soft p-4 text-xs text-arena-ink">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
              <div className="space-y-2">
                <p className="font-semibold">Cascade Conflict Detected</p>
                <ul className="list-disc space-y-1 pl-4 text-arena-ink-2">
                  {pendingConflict.conflicts.map((c) => (
                    <li key={c.matchId}>{c.reason}</li>
                  ))}
                </ul>
                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => sendMutation(pendingConflict.retryPayload)}
                    className="whitespace-nowrap rounded bg-warn px-3 py-1.5 font-semibold text-signal-ink hover:opacity-90"
                  >
                    Force cascade
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingConflict(null)}
                    className="rounded border border-arena-rule bg-arena-card px-3 py-1.5 text-arena-ink-2 hover:bg-arena-elevated"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Team Rosters */}
        <div className="grid grid-cols-2 gap-3">
          {[
            { label: "Side A", team: teamA },
            { label: "Side B", team: teamB },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded border border-arena-rule bg-arena-card p-3"
            >
              <div className="text-xs font-medium text-arena-muted">
                {item.label}
              </div>
              <div className="mt-0.5 truncate text-sm font-semibold text-arena-ink">
                {item.team ? `#${item.team.seed} ${item.team.name}` : "TBD"}
              </div>
              {item.team && item.team.members.length > 0 && (
                <ul className="mt-2 space-y-0.5 text-xs text-arena-muted">
                  {item.team.members.map((m) => (
                    <li key={m.id} className="truncate">
                      <span className="font-mono text-[11px]">
                        {m.role === "sub" ? "Sub" : `P${m.slotIndex}`}:
                      </span>{" "}
                      {m.gamerTag}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>

        {!isAdmin && (
          <div className="space-y-4">
            <div className="rounded border border-arena-rule bg-arena-card p-4 text-xs text-arena-ink-2">
              <p className="font-semibold text-arena-ink">Match summary</p>
              <p className="mt-1 text-arena-muted">
                Score: {sideAScore} to {sideBScore} ({match.status}).
                {match.ruleOverride && (
                  <>
                    <br />
                    Rule note: {match.ruleOverride}
                  </>
                )}
              </p>
              {match.reports.length > 0 && (
                <div className="mt-2 space-y-1 border-t border-arena-rule pt-2 text-xs text-arena-ink-2">
                  {match.reports.map((rep) => (
                    <div key={rep.id}>
                      Side {rep.side} reported {rep.sideAScore}-{rep.sideBScore}
                      {rep.disputed ? " (Disputed)" : ""}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {canParticipantReport && (
              <section className="space-y-3 rounded border border-signal/50 bg-arena-card p-4">
                <h4 className="text-sm font-semibold text-arena-ink">
                  {t("match.submitScore")}
                </h4>
                {reportNotice && (
                  <p className="text-xs text-live">{reportNotice}</p>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <label className="text-xs text-arena-muted">
                    {teamA?.name ?? "Side A"} score
                    <input
                      type="number"
                      min={0}
                      max={99}
                      value={sideAScore}
                      onChange={(e) => setSideAScore(Number(e.target.value))}
                      className="mt-1 w-full rounded border border-arena-rule bg-arena-panel px-2.5 py-1.5 font-mono text-sm text-arena-ink"
                    />
                  </label>
                  <label className="text-xs text-arena-muted">
                    {teamB?.name ?? "Side B"} score
                    <input
                      type="number"
                      min={0}
                      max={99}
                      value={sideBScore}
                      onChange={(e) => setSideBScore(Number(e.target.value))}
                      className="mt-1 w-full rounded border border-arena-rule bg-arena-panel px-2.5 py-1.5 font-mono text-sm text-arena-ink"
                    />
                  </label>
                </div>
                <label className="block text-xs text-arena-muted">
                  Screenshot link or match note (optional)
                  <input
                    value={proofNote}
                    onChange={(e) => setProofNote(e.target.value)}
                    placeholder="Match ID or screenshot URL"
                    className="mt-1 w-full rounded border border-arena-rule bg-arena-panel px-2.5 py-1.5 text-xs text-arena-ink"
                  />
                </label>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => submitPlayerReport(false)}
                    className="rounded bg-signal px-3.5 py-2 text-xs font-bold text-signal-ink hover:bg-signal-hover disabled:opacity-50"
                  >
                    {t("match.submitBtn")}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => submitPlayerReport(true)}
                    className="rounded border border-warn/60 bg-warn-soft px-3 py-2 text-xs font-semibold text-warn hover:opacity-90 disabled:opacity-50"
                  >
                    {t("match.disputeBtn")}
                  </button>
                </div>
              </section>
            )}
          </div>
        )}

        {isAdmin && (
          <>
            {match.reports.length > 0 && (
              <section className="space-y-2 rounded border border-warn/60 bg-warn-soft p-3.5 text-xs text-arena-ink">
                <p className="font-semibold text-warn">
                  Captain score submissions
                </p>
                {match.reports.map((rep) => (
                  <div key={rep.id} className="text-arena-ink-2">
                    Side {rep.side} reported {rep.sideAScore}-{rep.sideBScore}
                    {rep.disputed ? " (Disputed)" : ""}
                    {rep.proofNote ? ` — ${rep.proofNote}` : ""}
                  </div>
                ))}
              </section>
            )}
            {/* Live Score Section */}
            <section className="space-y-3 rounded border border-arena-rule bg-arena-card p-4">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold text-arena-ink">
                  {t("match.liveScore")}
                </h4>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as MatchStatus)}
                  className="rounded border border-arena-rule bg-arena-panel px-2.5 py-1 text-xs text-arena-ink"
                >
                  <option value="pending">Pending</option>
                  <option value="ready">Ready</option>
                  <option value="live">Live</option>
                  <option value="disputed">Disputed</option>
                  <option value="completed">Completed</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3 border-t border-arena-rule pt-3">
                <div className="p-2">
                  <div className="truncate text-xs text-arena-muted">
                    {teamA?.name ?? "Side A"}
                  </div>
                  <div className="mt-2 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => setSideAScore((s) => Math.max(0, s - 1))}
                      className="h-8 w-8 rounded border border-arena-rule bg-arena-panel text-sm font-bold hover:bg-arena-elevated"
                    >
                      -
                    </button>
                    <span className="font-display-arena text-3xl tabular-nums text-arena-ink">
                      {sideAScore}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSideAScore((s) => s + 1)}
                      className="h-8 w-8 rounded border border-signal bg-signal-soft text-sm font-bold text-signal hover:bg-signal hover:text-signal-ink"
                    >
                      +
                    </button>
                  </div>
                </div>

                <div className="border-l border-arena-rule p-2 pl-3">
                  <div className="truncate text-xs text-arena-muted">
                    {teamB?.name ?? "Side B"}
                  </div>
                  <div className="mt-2 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => setSideBScore((s) => Math.max(0, s - 1))}
                      className="h-8 w-8 rounded border border-arena-rule bg-arena-panel text-sm font-bold hover:bg-arena-elevated"
                    >
                      -
                    </button>
                    <span className="font-display-arena text-3xl tabular-nums text-arena-ink">
                      {sideBScore}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSideBScore((s) => s + 1)}
                      className="h-8 w-8 rounded border border-signal bg-signal-soft text-sm font-bold text-signal hover:bg-signal hover:text-signal-ink"
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    sendMutation({
                      action: "update_score",
                      sideAScore,
                      sideBScore,
                      status,
                      ...(games.length > 0 ? { games } : {}),
                    })
                  }
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded bg-signal px-3 py-2 text-xs font-bold text-signal-ink hover:bg-signal-hover disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {t("match.saveScore")}
                </button>

                {teamA && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      sendMutation({
                        action: "update_score",
                        sideAScore,
                        sideBScore,
                        overrideWinnerSide: "A",
                        ...(games.length > 0 ? { games } : {}),
                      })
                    }
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-live/50 bg-live-soft px-2.5 py-2 text-xs font-semibold text-live hover:opacity-90"
                  >
                    <ShieldAlert className="h-3.5 w-3.5" />
                    Win: {teamA.tag || teamA.name}
                  </button>
                )}

                {teamB && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      sendMutation({
                        action: "update_score",
                        sideAScore,
                        sideBScore,
                        overrideWinnerSide: "B",
                        ...(games.length > 0 ? { games } : {}),
                      })
                    }
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-live/50 bg-live-soft px-2.5 py-2 text-xs font-semibold text-live hover:opacity-90"
                  >
                    <ShieldAlert className="h-3.5 w-3.5" />
                    Win: {teamB.tag || teamB.name}
                  </button>
                )}

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => sendMutation({ action: "reset_match" })}
                  className="inline-flex items-center gap-1 rounded border border-arena-rule bg-arena-panel px-2.5 py-2 text-xs text-arena-ink-2 hover:bg-arena-elevated"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {t("match.reset")}
                </button>
              </div>

              <div className="space-y-2 border-t border-arena-rule pt-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-arena-ink-2">
                    {t("match.gamesHeading")}
                  </span>
                  <button
                    type="button"
                    disabled={games.length >= Math.max(bestOf, 7)}
                    onClick={() =>
                      updateGamesList([
                        ...games,
                        {
                          gameNumber: games.length + 1,
                          mapOrMode: "",
                          sideAPoints: 0,
                          sideBPoints: 0,
                          winnerSide: null,
                          notes: "",
                        },
                      ])
                    }
                    className="rounded bg-arena-panel px-2 py-1 text-[11px] font-semibold text-signal hover:bg-arena-elevated disabled:opacity-40"
                  >
                    + {t("match.addGame")}
                  </button>
                </div>

                {games.length > 0 && (
                  <div className="divide-y divide-arena-rule/70">
                    {games.map((g, idx) => (
                      <div
                        key={g.gameNumber}
                        className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-1.5">
                          <span className="w-7 shrink-0 text-[11px] font-semibold tabular-nums text-arena-muted">
                            G{g.gameNumber}
                          </span>
                          <input
                            value={g.mapOrMode}
                            onChange={(e) => {
                              const copy = [...games];
                              copy[idx] = { ...g, mapOrMode: e.target.value };
                              updateGamesList(copy);
                            }}
                            placeholder={t("match.mapPlaceholder")}
                            className="min-w-0 flex-1 rounded border border-arena-rule bg-arena-panel px-2 py-1 text-xs text-arena-ink"
                          />
                        </div>

                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min={0}
                            aria-label={`Game ${g.gameNumber} Side A points`}
                            value={g.sideAPoints}
                            onChange={(e) => {
                              const copy = [...games];
                              copy[idx] = {
                                ...g,
                                sideAPoints: Math.max(0, Number(e.target.value) || 0),
                              };
                              updateGamesList(copy);
                            }}
                            className="w-12 rounded border border-arena-rule bg-arena-panel px-1.5 py-1 text-center font-mono text-xs text-arena-ink"
                          />
                          <span className="text-arena-muted">:</span>
                          <input
                            type="number"
                            min={0}
                            aria-label={`Game ${g.gameNumber} Side B points`}
                            value={g.sideBPoints}
                            onChange={(e) => {
                              const copy = [...games];
                              copy[idx] = {
                                ...g,
                                sideBPoints: Math.max(0, Number(e.target.value) || 0),
                              };
                              updateGamesList(copy);
                            }}
                            className="w-12 rounded border border-arena-rule bg-arena-panel px-1.5 py-1 text-center font-mono text-xs text-arena-ink"
                          />

                          {(["A", "draw", "B"] as const).map((choice) => (
                            <button
                              key={choice}
                              type="button"
                              onClick={() => {
                                const copy = [...games];
                                copy[idx] = {
                                  ...g,
                                  winnerSide:
                                    g.winnerSide === choice ? null : choice,
                                };
                                updateGamesList(copy);
                              }}
                              className={`rounded px-1.5 py-1 text-[10px] font-bold ${
                                g.winnerSide === choice
                                  ? choice === "draw"
                                    ? "bg-warn text-arena-ink"
                                    : "bg-live text-live-ink"
                                  : "bg-arena-panel text-arena-muted hover:text-arena-ink"
                              }`}
                            >
                              {choice === "draw" ? "D" : choice}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* Match Rules */}
            <section className="space-y-3 rounded border border-arena-rule bg-arena-card p-4">
              <h4 className="text-sm font-semibold text-arena-ink">
                {t("match.rulesAndCode")}
              </h4>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-xs text-arena-muted">
                  Match code
                  <input
                    value={matchCode}
                    onChange={(e) => setMatchCode(e.target.value)}
                    className="mt-1 w-full rounded border border-arena-rule bg-arena-panel px-2.5 py-1.5 text-xs text-arena-ink"
                  />
                </label>
                <label className="text-xs text-arena-muted">
                  Series format
                  <select
                    value={bestOf}
                    onChange={(e) => setBestOf(Number(e.target.value))}
                    className="mt-1 w-full rounded border border-arena-rule bg-arena-panel px-2.5 py-1.5 text-xs text-arena-ink"
                  >
                    <option value={1}>Best of 1</option>
                    <option value={3}>Best of 3</option>
                    <option value={5}>Best of 5</option>
                    <option value={7}>Best of 7</option>
                  </select>
                </label>
              </div>
              <label className="block text-xs text-arena-muted">
                Rule override or map veto notes
                <textarea
                  rows={2}
                  value={ruleOverride}
                  onChange={(e) => setRuleOverride(e.target.value)}
                  placeholder="Optional per-match rule or map pool override"
                  className="mt-1 w-full rounded border border-arena-rule bg-arena-panel px-2.5 py-1.5 text-xs text-arena-ink"
                />
              </label>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  sendMutation({
                    action: "update_rules",
                    bestOf,
                    ruleOverride: ruleOverride.trim() || null,
                    code: matchCode.trim() || match.code,
                  })
                }
                className="rounded border border-arena-rule bg-arena-elevated px-3 py-1.5 text-xs font-semibold text-arena-ink hover:border-arena-rule-strong"
              >
                Save match rules
              </button>
            </section>

            {/* Slot Assignment */}
            <section className="space-y-3 rounded border border-arena-rule bg-arena-card p-4">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold text-arena-ink">
                  {t("match.slotAssignment")}
                </h4>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => sendMutation({ action: "swap_sides" })}
                  className="inline-flex items-center gap-1 rounded border border-arena-rule bg-arena-panel px-2.5 py-1 text-xs text-arena-ink-2 hover:bg-arena-elevated"
                >
                  <ArrowLeftRight className="h-3 w-3" />
                  {t("match.swapSides")}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-arena-muted">Side A</label>
                  <div className="mt-1 flex gap-1.5">
                    <select
                      value={slotAId}
                      onChange={(e) => setSlotAId(e.target.value)}
                      className="w-full rounded border border-arena-rule bg-arena-panel px-2 py-1.5 text-xs text-arena-ink"
                    >
                      <option value="">Empty / TBD</option>
                      {teams.map((t) => (
                        <option key={t.id} value={t.id}>
                          #{t.seed} {t.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        sendMutation({
                          action: "assign_slot",
                          slot: "A",
                          teamId: slotAId || null,
                        })
                      }
                      className="rounded border border-arena-rule bg-arena-elevated px-2.5 text-xs font-medium text-arena-ink hover:border-arena-rule-strong"
                    >
                      Set
                    </button>
                  </div>
                </div>

                <div>
                  <label className="text-xs text-arena-muted">Side B</label>
                  <div className="mt-1 flex gap-1.5">
                    <select
                      value={slotBId}
                      onChange={(e) => setSlotBId(e.target.value)}
                      className="w-full rounded border border-arena-rule bg-arena-panel px-2 py-1.5 text-xs text-arena-ink"
                    >
                      <option value="">Empty / TBD</option>
                      {teams.map((t) => (
                        <option key={t.id} value={t.id}>
                          #{t.seed} {t.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        sendMutation({
                          action: "assign_slot",
                          slot: "B",
                          teamId: slotBId || null,
                        })
                      }
                      className="rounded border border-arena-rule bg-arena-elevated px-2.5 text-xs font-medium text-arena-ink hover:border-arena-rule-strong"
                    >
                      Set
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {/* Custom DAG Bracket Routing */}
            <section className="space-y-3 rounded border border-arena-rule bg-arena-card p-4">
              <div className="flex items-center gap-1.5">
                <GitBranch className="h-4 w-4 text-edge-win" />
                <h4 className="text-sm font-semibold text-arena-ink">
                  {t("match.routing")}
                </h4>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-end gap-2">
                  <label className="flex-1 text-xs text-arena-muted">
                    {t("match.winnerTo")}
                    <select
                      value={winnerNextMatchId}
                      onChange={(e) => setWinnerNextMatchId(e.target.value)}
                      className="mt-1 w-full rounded border border-arena-rule bg-arena-panel px-2 py-1.5 text-xs text-arena-ink"
                    >
                      <option value="">None (end of path)</option>
                      {otherMatches.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.code} (R{m.round})
                        </option>
                      ))}
                    </select>
                  </label>
                  <select
                    value={winnerNextSlot}
                    onChange={(e) =>
                      setWinnerNextSlot(e.target.value as SlotSide)
                    }
                    className="rounded border border-arena-rule bg-arena-panel px-2 py-1.5 text-xs text-arena-ink"
                  >
                    <option value="A">Slot A</option>
                    <option value="B">Slot B</option>
                  </select>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      sendMutation({
                        action: "reroute",
                        branch: "winner",
                        nextMatchId: winnerNextMatchId || null,
                        nextSlot: winnerNextMatchId ? winnerNextSlot : null,
                      })
                    }
                    className="rounded border border-edge-win/50 bg-arena-elevated px-3 py-1.5 text-xs font-semibold text-edge-win hover:bg-arena-panel"
                  >
                    Apply
                  </button>
                </div>

                <div className="flex items-end gap-2">
                  <label className="flex-1 text-xs text-arena-muted">
                    Loser drops to
                    <select
                      value={loserNextMatchId}
                      onChange={(e) => setLoserNextMatchId(e.target.value)}
                      className="mt-1 w-full rounded border border-arena-rule bg-arena-panel px-2 py-1.5 text-xs text-arena-ink"
                    >
                      <option value="">None (eliminated)</option>
                      {otherMatches.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.code} (R{m.round})
                        </option>
                      ))}
                    </select>
                  </label>
                  <select
                    value={loserNextSlot}
                    onChange={(e) =>
                      setLoserNextSlot(e.target.value as SlotSide)
                    }
                    className="rounded border border-arena-rule bg-arena-panel px-2 py-1.5 text-xs text-arena-ink"
                  >
                    <option value="A">Slot A</option>
                    <option value="B">Slot B</option>
                  </select>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      sendMutation({
                        action: "reroute",
                        branch: "loser",
                        nextMatchId: loserNextMatchId || null,
                        nextSlot: loserNextMatchId ? loserNextSlot : null,
                      })
                    }
                    className="rounded border border-warn/50 bg-arena-elevated px-3 py-1.5 text-xs font-semibold text-warn hover:bg-arena-panel"
                  >
                    Apply
                  </button>
                </div>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
