"use client";

import { useState } from "react";
import { AlertTriangle, ArrowLeftRight, GitBranch, RotateCcw, Save, ShieldAlert, X } from "lucide-react";
import type { CascadeConflict } from "@/lib/bracket-engine";
import type { MatchWithGames, TeamWithMembers, TournamentSnapshot } from "@/lib/tournament-service";
import type { MatchStatus, SlotSide } from "@/db/schema";

interface MatchInspectorDrawerProps {
  slug: string;
  adminToken: string | null;
  isAdmin: boolean;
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
  match,
  allMatches,
  teams,
  onClose,
  onUpdated,
}: MatchInspectorDrawerProps) {
  const teamA = teams.find((t) => t.id === match.sideATeamId);
  const teamB = teams.find((t) => t.id === match.sideBTeamId);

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

  return (
    <div className="fixed inset-y-0 right-0 z-50 flex w-full max-w-lg flex-col border-l border-slate-800 bg-[#0b1120] shadow-2xl">
      <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-base font-bold text-cyan-300">
              {match.code}
            </span>
            <span className="rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
              Round {match.round} • Bo{match.bestOf}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">
            {teamA ? teamA.name : "TBD"} vs {teamB ? teamB.name : "TBD"}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-6 overflow-y-auto p-5">
        {error && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
            {error}
          </div>
        )}

        {pendingConflict && (
          <div className="rounded-xl border border-amber-500/50 bg-amber-500/10 p-4 text-xs text-amber-100">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <div className="space-y-2">
                <p className="font-semibold">
                  Cascade Conflict Detected
                </p>
                <ul className="list-disc space-y-1 pl-4 text-amber-200/90">
                  {pendingConflict.conflicts.map((c) => (
                    <li key={c.matchId}>{c.reason}</li>
                  ))}
                </ul>
                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => sendMutation(pendingConflict.retryPayload)}
                    className="rounded-md bg-amber-500 px-3 py-1.5 font-semibold text-slate-950 hover:bg-amber-400"
                  >
                    Force Reset &amp; Cascade
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingConflict(null)}
                    className="rounded-md border border-slate-700 px-3 py-1.5 text-slate-200 hover:bg-slate-800"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Team Rosters Preview */}
        <div className="grid grid-cols-2 gap-3">
          {[
            { label: "Side A", team: teamA },
            { label: "Side B", team: teamB },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-lg border border-slate-800 bg-slate-900/60 p-3"
            >
              <div className="text-[11px] font-medium uppercase text-slate-400">
                {item.label}
              </div>
              <div className="mt-0.5 truncate text-sm font-semibold text-slate-100">
                {item.team ? `#${item.team.seed} ${item.team.name}` : "TBD"}
              </div>
              {item.team && item.team.members.length > 0 && (
                <ul className="mt-2 space-y-0.5 text-[11px] text-slate-400">
                  {item.team.members.map((m) => (
                    <li key={m.id} className="truncate">
                      <span className="text-slate-500">
                        {m.role === "sub" ? "SUB" : `P${m.slotIndex}`}:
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
          <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4 text-xs text-slate-300">
            <p className="font-medium text-slate-200">Spectator View</p>
            <p className="mt-1 text-slate-400">
              Current score: {sideAScore} - {sideBScore} ({match.status}).
              {match.ruleOverride && (
                <>
                  <br />
                  Match rule note: {match.ruleOverride}
                </>
              )}
            </p>
          </div>
        )}

        {isAdmin && (
          <>
            {/* Live Score Section */}
            <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/50 p-4">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Live Score Control
                </h4>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as MatchStatus)}
                  className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200"
                >
                  <option value="pending">pending</option>
                  <option value="ready">ready</option>
                  <option value="live">live</option>
                  <option value="disputed">disputed</option>
                  <option value="completed">completed</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
                  <div className="truncate text-xs text-slate-400">
                    {teamA?.name ?? "Side A"}
                  </div>
                  <div className="mt-2 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => setSideAScore((s) => Math.max(0, s - 1))}
                      className="h-8 w-8 rounded border border-slate-700 bg-slate-800 text-sm font-bold hover:bg-slate-700"
                    >
                      -
                    </button>
                    <span className="font-mono text-2xl font-bold tabular-nums text-white">
                      {sideAScore}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSideAScore((s) => s + 1)}
                      className="h-8 w-8 rounded border border-cyan-500/40 bg-cyan-500/20 text-sm font-bold text-cyan-200 hover:bg-cyan-500/30"
                    >
                      +
                    </button>
                  </div>
                </div>

                <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
                  <div className="truncate text-xs text-slate-400">
                    {teamB?.name ?? "Side B"}
                  </div>
                  <div className="mt-2 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => setSideBScore((s) => Math.max(0, s - 1))}
                      className="h-8 w-8 rounded border border-slate-700 bg-slate-800 text-sm font-bold hover:bg-slate-700"
                    >
                      -
                    </button>
                    <span className="font-mono text-2xl font-bold tabular-nums text-white">
                      {sideBScore}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSideBScore((s) => s + 1)}
                      className="h-8 w-8 rounded border border-cyan-500/40 bg-cyan-500/20 text-sm font-bold text-cyan-200 hover:bg-cyan-500/30"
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
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  Save Live Score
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
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-2 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
                  >
                    <ShieldAlert className="h-3.5 w-3.5" />
                    Force Win: {teamA.tag || teamA.name}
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
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-2 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
                  >
                    <ShieldAlert className="h-3.5 w-3.5" />
                    Force Win: {teamB.tag || teamB.name}
                  </button>
                )}

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => sendMutation({ action: "reset_match" })}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-2 text-xs text-slate-300 hover:bg-slate-800"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset
                </button>
              </div>
            </section>

            {/* Rules Override */}
            <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/50 p-4">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Match Rules &amp; Label
              </h4>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-xs text-slate-400">
                  Match Code
                  <input
                    value={matchCode}
                    onChange={(e) => setMatchCode(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                  />
                </label>
                <label className="text-xs text-slate-400">
                  Best-Of Format
                  <select
                    value={bestOf}
                    onChange={(e) => setBestOf(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                  >
                    <option value={1}>Best of 1</option>
                    <option value={3}>Best of 3</option>
                    <option value={5}>Best of 5</option>
                    <option value={7}>Best of 7</option>
                  </select>
                </label>
              </div>
              <label className="block text-xs text-slate-400">
                Per-Match Rule Override / Map Notes
                <textarea
                  rows={2}
                  value={ruleOverride}
                  onChange={(e) => setRuleOverride(e.target.value)}
                  placeholder="e.g. Map pool: Ascent, Bind, Haven. Higher seed picks side."
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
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
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                Save Match Rules
              </button>
            </section>

            {/* Slot Assignment & Swap */}
            <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/50 p-4">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Slot Assignment
                </h4>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => sendMutation({ action: "swap_sides" })}
                  className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
                >
                  <ArrowLeftRight className="h-3 w-3" />
                  Swap A &harr; B
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] text-slate-400">Side A Team</label>
                  <div className="mt-1 flex gap-1.5">
                    <select
                      value={slotAId}
                      onChange={(e) => setSlotAId(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
                    >
                      <option value="">-- Empty / TBD --</option>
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
                      className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 text-xs hover:bg-slate-700"
                    >
                      Set
                    </button>
                  </div>
                </div>

                <div>
                  <label className="text-[11px] text-slate-400">Side B Team</label>
                  <div className="mt-1 flex gap-1.5">
                    <select
                      value={slotBId}
                      onChange={(e) => setSlotBId(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
                    >
                      <option value="">-- Empty / TBD --</option>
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
                      className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 text-xs hover:bg-slate-700"
                    >
                      Set
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {/* Custom DAG Bracket Routing */}
            <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/50 p-4">
              <div className="flex items-center gap-1.5">
                <GitBranch className="h-3.5 w-3.5 text-cyan-400" />
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Custom Next-Slot Routing (DAG)
                </h4>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-end gap-2">
                  <label className="flex-1 text-[11px] text-slate-400">
                    Winner Advances To
                    <select
                      value={winnerNextMatchId}
                      onChange={(e) => setWinnerNextMatchId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
                    >
                      <option value="">-- None (End of path) --</option>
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
                    className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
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
                    className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:bg-slate-700"
                  >
                    Apply
                  </button>
                </div>

                <div className="flex items-end gap-2">
                  <label className="flex-1 text-[11px] text-slate-400">
                    Loser Drops To
                    <select
                      value={loserNextMatchId}
                      onChange={(e) => setLoserNextMatchId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
                    >
                      <option value="">-- None (Eliminated) --</option>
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
                    className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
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
                    className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-amber-300 hover:bg-slate-700"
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
