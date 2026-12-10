"use client";

import { useMemo } from "react";
import type { MatchWithGames, TeamWithMembers } from "@/lib/tournament-service";
import type { BracketSection } from "@/db/schema";

interface BracketBoardProps {
  matches: MatchWithGames[];
  teams: TeamWithMembers[];
  selectedMatchId: string | null;
  onSelectMatch: (matchId: string) => void;
  isAdmin: boolean;
}

const SECTION_META: Array<{ key: BracketSection; label: string }> = [
  { key: "winners", label: "Winners Bracket" },
  { key: "losers", label: "Losers Bracket" },
  { key: "grand_final", label: "Finals" },
  { key: "group", label: "Group Stage (Round Robin)" },
  { key: "swiss", label: "Swiss Rounds" },
  { key: "custom", label: "Custom Matches" },
];

const STATUS_BADGE: Record<string, string> = {
  pending: "bg-slate-800 text-slate-400 border-slate-700",
  ready: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  live: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40",
  disputed: "bg-amber-500/20 text-amber-300 border-amber-500/40",
  completed: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
  bye: "bg-slate-800/60 text-slate-500 border-slate-800",
};

export function BracketBoard({
  matches,
  teams,
  selectedMatchId,
  onSelectMatch,
  isAdmin,
}: BracketBoardProps) {
  const teamMap = useMemo(
    () => new Map(teams.map((t) => [t.id, t])),
    [teams],
  );
  const matchMap = useMemo(
    () => new Map(matches.map((m) => [m.id, m])),
    [matches],
  );

  const groupedSections = useMemo(() => {
    const out: Array<{
      key: BracketSection;
      label: string;
      rounds: Array<{ round: number; items: MatchWithGames[] }>;
    }> = [];

    for (const sec of SECTION_META) {
      const secMatches = matches.filter((m) => m.bracketSection === sec.key);
      if (secMatches.length === 0) continue;

      const byRound = new Map<number, MatchWithGames[]>();
      for (const m of secMatches) {
        const arr = byRound.get(m.round) ?? [];
        arr.push(m);
        byRound.set(m.round, arr);
      }

      const rounds = [...byRound.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([round, items]) => ({
          round,
          items: items.sort((a, b) => a.position - b.position),
        }));

      out.push({ key: sec.key, label: sec.label, rounds });
    }
    return out;
  }, [matches]);

  if (matches.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-700 bg-slate-900/40 p-10 text-center">
        <p className="text-base font-medium text-slate-200">
          No bracket matches generated yet
        </p>
        <p className="mt-1 text-sm text-slate-400">
          {isAdmin
            ? "Import or add at least 2 teams first, then click Generate Bracket or Add Custom Match."
            : "The organizer is still setting up the teams and bracket."}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {groupedSections.map((section) => (
        <div
          key={section.key}
          className="rounded-xl border border-slate-800 bg-slate-900/50 p-4"
        >
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-sm font-semibold uppercase tracking-wider text-cyan-300">
              {section.label}
            </h3>
            <span className="text-xs text-slate-400">
              {section.rounds.reduce((sum, r) => sum + r.items.length, 0)} matches
            </span>
          </div>

          <div className="overflow-x-auto pb-2">
            <div className="flex min-w-max gap-5">
              {section.rounds.map((col) => (
                <div key={col.round} className="w-72 shrink-0 space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-800 pb-1.5 text-xs font-medium uppercase tracking-wider text-slate-400">
                    <span>Round {col.round}</span>
                    <span>{col.items.length}</span>
                  </div>

                  <div className="space-y-3">
                    {col.items.map((m) => {
                      const teamA = m.sideATeamId
                        ? teamMap.get(m.sideATeamId)
                        : undefined;
                      const teamB = m.sideBTeamId
                        ? teamMap.get(m.sideBTeamId)
                        : undefined;
                      const winNext = m.winnerNextMatchId
                        ? matchMap.get(m.winnerNextMatchId)
                        : undefined;
                      const loseNext = m.loserNextMatchId
                        ? matchMap.get(m.loserNextMatchId)
                        : undefined;
                      const isSelected = selectedMatchId === m.id;

                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => onSelectMatch(m.id)}
                          className={`w-full rounded-lg border text-left transition-all ${
                            isSelected
                              ? "border-cyan-400 bg-slate-800/90 ring-2 ring-cyan-400/25"
                              : "border-slate-800 bg-slate-950/70 hover:border-slate-600 hover:bg-slate-900/90"
                          }`}
                        >
                          <div className="flex items-center justify-between border-b border-slate-800/80 px-3 py-1.5 text-[11px]">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-semibold text-slate-200">
                                {m.code}
                              </span>
                              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                                Bo{m.bestOf}
                              </span>
                              {m.ruleOverride && (
                                <span
                                  title={m.ruleOverride}
                                  className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300"
                                >
                                  Rule
                                </span>
                              )}
                            </div>
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase ${
                                STATUS_BADGE[m.status] ?? STATUS_BADGE.pending
                              }`}
                            >
                              {m.status === "live" && (
                                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                              )}
                              {m.status}
                            </span>
                          </div>

                          <div className="divide-y divide-slate-800/60">
                            {[
                              {
                                slot: "A",
                                team: teamA,
                                score: m.sideAScore,
                                isWinner:
                                  m.winnerTeamId !== null &&
                                  m.winnerTeamId === m.sideATeamId,
                              },
                              {
                                slot: "B",
                                team: teamB,
                                score: m.sideBScore,
                                isWinner:
                                  m.winnerTeamId !== null &&
                                  m.winnerTeamId === m.sideBTeamId,
                              },
                            ].map((side) => (
                              <div
                                key={side.slot}
                                className={`flex items-center justify-between px-3 py-2 text-xs ${
                                  side.isWinner
                                    ? "bg-emerald-500/10 font-semibold text-emerald-200"
                                    : "text-slate-200"
                                }`}
                              >
                                <div className="flex min-w-0 items-center gap-2">
                                  <span className="w-5 shrink-0 text-[10px] font-mono text-slate-500">
                                    {side.team ? `#${side.team.seed}` : side.slot}
                                  </span>
                                  <span className="truncate">
                                    {side.team ? (
                                      <>
                                        {side.team.tag && (
                                          <span className="mr-1.5 text-[10px] font-mono text-cyan-400">
                                            [{side.team.tag}]
                                          </span>
                                        )}
                                        {side.team.name}
                                      </>
                                    ) : m.isBye ? (
                                      <span className="italic text-slate-500">
                                        BYE
                                      </span>
                                    ) : (
                                      <span className="italic text-slate-500">
                                        TBD
                                      </span>
                                    )}
                                  </span>
                                </div>
                                <span className="ml-2 shrink-0 font-mono text-sm font-bold tabular-nums">
                                  {side.score}
                                </span>
                              </div>
                            ))}
                          </div>

                          {(winNext || loseNext) && (
                            <div className="flex flex-wrap gap-2 border-t border-slate-800/80 px-3 py-1 text-[10px] text-slate-400">
                              {winNext && (
                                <span>
                                  W &rarr;{" "}
                                  <strong className="text-slate-200">
                                    {winNext.code}
                                  </strong>{" "}
                                  ({m.winnerNextSlot})
                                </span>
                              )}
                              {loseNext && (
                                <span>
                                  L &rarr;{" "}
                                  <strong className="text-amber-300">
                                    {loseNext.code}
                                  </strong>{" "}
                                  ({m.loserNextSlot})
                                </span>
                              )}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
