"use client";

import { useMemo, useState } from "react";
import { ZoomIn, ZoomOut } from "lucide-react";
import type { MatchWithGames, TeamWithMembers } from "@/lib/tournament-service";
import { useI18n } from "./I18nProvider";

interface BracketBoardProps {
  matches: MatchWithGames[];
  teams: TeamWithMembers[];
  selectedMatchId: string | null;
  onSelectMatch: (matchId: string) => void;
  isAdmin: boolean;
}

const CARD_W = 264;
const CARD_H = 114;
const COL_GAP = 64;
const ROW_GAP = 22;
const PAD_X = 20;
const HEADER_H = 38;

const STATUS_LABEL: Record<string, string> = {
  pending: "Pending",
  ready: "Ready",
  live: "Live",
  disputed: "Disputed",
  completed: "Final",
  bye: "Bye",
};

const STATUS_STYLE: Record<string, string> = {
  pending: "bg-arena-elevated text-arena-muted border-arena-rule",
  ready: "bg-arena-card text-edge-win border-edge-win/50",
  live: "bg-live-soft text-live border-live/60",
  disputed: "bg-warn-soft text-warn border-warn/60",
  completed: "bg-arena-elevated text-arena-ink-2 border-arena-rule-strong",
  bye: "bg-arena-panel text-arena-muted border-arena-rule",
};

interface PositionedNode {
  match: MatchWithGames;
  colIdx: number;
  x: number;
  y: number;
}

interface SvgEdge {
  id: string;
  sourceId: string;
  targetId: string;
  kind: "winner" | "loser";
  slot: "A" | "B";
  path: string;
  labelX: number;
  labelY: number;
}

function buildGraphLayout(sectionMatches: MatchWithGames[]) {
  if (sectionMatches.length === 0) {
    return {
      nodes: [] as PositionedNode[],
      edges: [] as SvgEdge[],
      rounds: [] as Array<{ colIdx: number; round: number; x: number; count: number }>,
      width: 600,
      height: 240,
    };
  }

  // Group into ordered columns by (round, section priority so grand_final sits after winners)
  const roundNums = [...new Set(sectionMatches.map((m) => m.round))].sort(
    (a, b) => a - b,
  );
  const colIndexByRound = new Map(roundNums.map((r, idx) => [r, idx]));
  const idsInCanvas = new Set(sectionMatches.map((m) => m.id));

  // Precompute incoming feeders within this canvas
  const incomingByTarget = new Map<string, string[]>();
  for (const m of sectionMatches) {
    if (m.winnerNextMatchId && idsInCanvas.has(m.winnerNextMatchId)) {
      const list = incomingByTarget.get(m.winnerNextMatchId) ?? [];
      list.push(m.id);
      incomingByTarget.set(m.winnerNextMatchId, list);
    }
    if (m.loserNextMatchId && idsInCanvas.has(m.loserNextMatchId)) {
      const list = incomingByTarget.get(m.loserNextMatchId) ?? [];
      list.push(m.id);
      incomingByTarget.set(m.loserNextMatchId, list);
    }
  }

  const posMap = new Map<string, PositionedNode>();
  const roundsMeta: Array<{ colIdx: number; round: number; x: number; count: number }> = [];

  for (const r of roundNums) {
    const colIdx = colIndexByRound.get(r)!;
    const x = PAD_X + colIdx * (CARD_W + COL_GAP);
    const items = sectionMatches
      .filter((m) => m.round === r)
      .sort((a, b) => a.position - b.position);

    roundsMeta.push({ colIdx, round: r, x, count: items.length });

    let prevBottom = HEADER_H - ROW_GAP;
    items.forEach((m, idx) => {
      let desiredY = HEADER_H + idx * (CARD_H + ROW_GAP);

      if (colIdx > 0) {
        const feeders = (incomingByTarget.get(m.id) ?? [])
          .map((fid) => posMap.get(fid))
          .filter((n): n is PositionedNode => Boolean(n));
        if (feeders.length > 0) {
          const minY = Math.min(...feeders.map((f) => f.y));
          const maxY = Math.max(...feeders.map((f) => f.y));
          desiredY = Math.round((minY + maxY) / 2);
        }
      }

      const y = Math.max(desiredY, prevBottom + ROW_GAP);
      prevBottom = y + CARD_H;
      posMap.set(m.id, { match: m, colIdx, x, y });
    });
  }

  const nodes = [...posMap.values()];
  const edges: SvgEdge[] = [];

  for (const node of nodes) {
    const m = node.match;
    const targets: Array<{
      kind: "winner" | "loser";
      targetId: string | null;
      slot: "A" | "B" | null;
    }> = [
      { kind: "winner", targetId: m.winnerNextMatchId, slot: m.winnerNextSlot },
      { kind: "loser", targetId: m.loserNextMatchId, slot: m.loserNextSlot },
    ];

    for (const t of targets) {
      if (!t.targetId || !t.slot) continue;
      const dst = posMap.get(t.targetId);
      if (!dst) continue;

      const startX = node.x + CARD_W;
      const startY =
        node.y + (t.kind === "winner" ? CARD_H * 0.42 : CARD_H * 0.72);
      const endX = dst.x;
      const endY =
        dst.y + (t.slot === "A" ? CARD_H * 0.38 : CARD_H * 0.72);

      // Handle same-column or reverse-column custom links cleanly
      let path: string;
      let labelX: number;
      let labelY: number;

      if (dst.x > node.x + CARD_W + 8) {
        const midX = Math.round(startX + (endX - startX) * 0.5);
        path = `M ${startX} ${startY} H ${midX} V ${endY} H ${endX}`;
        labelX = endX - 14;
        labelY = endY - 6;
      } else {
        const detourY = Math.max(node.y, dst.y) + CARD_H + 16;
        path = `M ${startX} ${startY} H ${startX + 18} V ${detourY} H ${endX - 18} V ${endY} H ${endX}`;
        labelX = endX - 14;
        labelY = endY - 6;
      }

      edges.push({
        id: `${m.id}-${t.kind}-${dst.match.id}`,
        sourceId: m.id,
        targetId: dst.match.id,
        kind: t.kind,
        slot: t.slot,
        path,
        labelX,
        labelY,
      });
    }
  }

  const maxX = Math.max(...nodes.map((n) => n.x + CARD_W), 400);
  const maxY = Math.max(...nodes.map((n) => n.y + CARD_H), 200);

  return {
    nodes,
    edges,
    rounds: roundsMeta,
    width: maxX + PAD_X,
    height: maxY + 28,
  };
}

function MatchCardContent({
  match,
  teamMap,
  matchMap,
  isSelected,
  onSelect,
  compact,
  statusLabel,
}: {
  match: MatchWithGames;
  teamMap: Map<string, TeamWithMembers>;
  matchMap: Map<string, MatchWithGames>;
  isSelected: boolean;
  onSelect: () => void;
  compact?: boolean;
  statusLabel: string;
}) {
  const teamA = match.sideATeamId ? teamMap.get(match.sideATeamId) : undefined;
  const teamB = match.sideBTeamId ? teamMap.get(match.sideBTeamId) : undefined;
  const winNext = match.winnerNextMatchId
    ? matchMap.get(match.winnerNextMatchId)
    : undefined;
  const loseNext = match.loserNextMatchId
    ? matchMap.get(match.loserNextMatchId)
    : undefined;

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-label={`Inspect match ${match.code}`}
      className={`flex w-full flex-col justify-between whitespace-nowrap rounded border text-left transition-colors ${
        compact ? "min-h-[108px]" : "h-[114px]"
      } ${
        isSelected
          ? "border-signal bg-arena-elevated ring-2 ring-signal/40"
          : "border-arena-rule bg-arena-card hover:border-arena-rule-strong hover:bg-arena-elevated"
      }`}
    >
      {/* Top match strip */}
      <div className="flex items-center justify-between border-b border-arena-rule px-2.5 py-1 text-xs">
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-[11px] font-semibold text-arena-ink">
            {match.code}
          </span>
          <span className="rounded bg-arena-panel px-1.5 py-0.5 text-[10px] font-medium text-arena-muted">
            Bo{match.bestOf}
          </span>
          {match.ruleOverride && (
            <span
              title={match.ruleOverride}
              className="rounded bg-warn-soft px-1.5 py-0.5 text-[10px] font-medium text-warn"
            >
              Custom rule
            </span>
          )}
        </div>
        <span
          className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
            STATUS_STYLE[match.status] ?? STATUS_STYLE.pending
          }`}
        >
          {match.status === "live" && (
            <span className="arena-live-pulse h-1.5 w-1.5 rounded-full bg-live" />
          )}
          {statusLabel}
        </span>
      </div>

      {/* Team Rows */}
      <div className="divide-y divide-arena-rule/70">
        {[
          {
            slot: "A",
            team: teamA,
            score: match.sideAScore,
            isWinner:
              match.winnerTeamId !== null &&
              match.winnerTeamId === match.sideATeamId,
          },
          {
            slot: "B",
            team: teamB,
            score: match.sideBScore,
            isWinner:
              match.winnerTeamId !== null &&
              match.winnerTeamId === match.sideBTeamId,
          },
        ].map((side) => (
          <div
            key={side.slot}
            className={`flex items-center justify-between px-2.5 py-1.5 text-xs ${
              side.isWinner
                ? "bg-live-soft/80 font-semibold text-arena-ink"
                : "text-arena-ink-2"
            }`}
          >
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="w-5 shrink-0 font-mono text-[10px] text-arena-muted">
                {side.team ? `#${side.team.seed}` : side.slot}
              </span>
              <span className="truncate">
                {side.team ? (
                  <>
                    {side.team.tag && (
                      <span className="mr-1 font-display-arena text-sm text-signal">
                        {side.team.tag}
                      </span>
                    )}
                    <span>{side.team.name}</span>
                  </>
                ) : match.isBye ? (
                  <span className="text-arena-muted">Bye</span>
                ) : (
                  <span className="text-arena-muted">TBD</span>
                )}
              </span>
            </div>
            <span
              className={`ml-2 shrink-0 rounded px-1.5 py-0.5 font-display-arena text-base tabular-nums ${
                side.isWinner
                  ? "bg-live text-live-ink"
                  : "bg-arena-panel text-arena-ink"
              }`}
            >
              {side.score}
            </span>
          </div>
        ))}
      </div>

      {/* Route hint strip */}
      <div className="flex items-center justify-between border-t border-arena-rule/70 bg-arena-panel/60 px-2.5 py-0.5 text-[10px] text-arena-muted">
        <span className="truncate">
          {winNext ? `Win to ${winNext.code} (${match.winnerNextSlot})` : "Finals path"}
        </span>
        {loseNext && (
          <span className="ml-2 shrink-0 text-warn">
            Loss to {loseNext.code} ({match.loserNextSlot})
          </span>
        )}
      </div>
    </button>
  );
}

export function BracketBoard({
  matches,
  teams,
  selectedMatchId,
  onSelectMatch,
  isAdmin,
}: BracketBoardProps) {
  const { t } = useI18n();
  const [zoom, setZoom] = useState(1);
  const [hoveredMatchId, setHoveredMatchId] = useState<string | null>(null);

  const statusText = (status: string) => {
    switch (status) {
      case "pending":
        return t("bracket.status.pending");
      case "ready":
        return t("bracket.status.ready");
      case "live":
        return t("bracket.status.live");
      case "disputed":
        return t("bracket.status.disputed");
      case "completed":
        return t("bracket.status.completed");
      case "bye":
        return t("bracket.status.bye");
      default:
        return STATUS_LABEL[status] ?? status;
    }
  };

  const teamMap = useMemo(
    () => new Map(teams.map((t) => [t.id, t])),
    [teams],
  );
  const matchMap = useMemo(
    () => new Map(matches.map((m) => [m.id, m])),
    [matches],
  );

  // Split tree-based brackets (Upper = Winners + Grand Final, Losers, Custom) vs schedule tables (Round Robin, Swiss)
  const { upperGraph, losersGraph, customGraph, groupRounds, swissRounds } =
    useMemo(() => {
      const winners = matches.filter((m) => m.bracketSection === "winners");
      const gf = matches.filter((m) => m.bracketSection === "grand_final");
      const maxWinRound = winners.reduce((mx, m) => Math.max(mx, m.round), 0);
      const upperCombined = [
        ...winners,
        ...gf.map((m) => ({
          ...m,
          round: Math.max(m.round, maxWinRound + 1),
        })),
      ];

      const losers = matches.filter((m) => m.bracketSection === "losers");
      const custom = matches.filter((m) => m.bracketSection === "custom");

      const groupByRound = new Map<number, MatchWithGames[]>();
      const swissByRound = new Map<number, MatchWithGames[]>();
      for (const m of matches) {
        if (m.bracketSection === "group") {
          const arr = groupByRound.get(m.round) ?? [];
          arr.push(m);
          groupByRound.set(m.round, arr);
        } else if (m.bracketSection === "swiss") {
          const arr = swissByRound.get(m.round) ?? [];
          arr.push(m);
          swissByRound.set(m.round, arr);
        }
      }

      const toSortedRounds = (map: Map<number, MatchWithGames[]>) =>
        [...map.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([round, items]) => ({
            round,
            items: items.sort((a, b) => a.position - b.position),
          }));

      return {
        upperGraph: buildGraphLayout(upperCombined),
        losersGraph: buildGraphLayout(losers),
        customGraph: buildGraphLayout(custom),
        groupRounds: toSortedRounds(groupByRound),
        swissRounds: toSortedRounds(swissByRound),
      };
    }, [matches]);

  if (matches.length === 0) {
    return (
      <div className="rounded border border-dashed border-arena-rule-strong bg-arena-panel p-10 text-center">
        <p className="font-display-arena text-2xl text-arena-ink">
          {t("bracket.emptyTitle")}
        </p>
        <p className="mt-1.5 text-sm text-arena-muted">
          {isAdmin ? t("bracket.emptyAdmin") : t("bracket.emptySpec")}
        </p>
      </div>
    );
  }

  const activeHighlightId = hoveredMatchId ?? selectedMatchId;

  const renderGraphSection = (
    title: string,
    layout: ReturnType<typeof buildGraphLayout>,
  ) => {
    if (layout.nodes.length === 0) return null;

    return (
      <section className="rounded border border-arena-rule bg-arena-panel p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-arena-rule pb-2.5">
          <h3 className="font-display-arena text-xl text-arena-ink">
            {title}
          </h3>
          <span className="text-xs text-arena-muted">
            {t("bracket.matchesCount", { count: layout.nodes.length })}
          </span>
        </div>

        <div className="overflow-x-auto pb-2">
          <div
            style={{
              width: Math.round(layout.width * zoom),
              height: Math.round(layout.height * zoom),
            }}
            className="relative"
          >
            <div
              style={{
                width: layout.width,
                height: layout.height,
                transform: `scale(${zoom})`,
                transformOrigin: "top left",
              }}
              className="relative"
            >
              {/* Round Column Headers */}
              {layout.rounds.map((r) => (
                <div
                  key={r.colIdx}
                  style={{ left: r.x, top: 4, width: CARD_W }}
                  className="absolute flex items-center justify-between border-b border-arena-rule pb-1 text-xs font-medium text-arena-muted"
                >
                  <span>{t("bracket.roundLabel", { round: r.round })}</span>
                  <span className="font-mono text-[11px]">{r.count}</span>
                </div>
              ))}

              {/* SVG Connector Graph */}
              <svg
                width={layout.width}
                height={layout.height}
                aria-label={`${title} bracket graph`}
                className="pointer-events-none absolute inset-0"
              >
                {layout.edges.map((edge) => {
                  const isConnected =
                    activeHighlightId !== null &&
                    (edge.sourceId === activeHighlightId ||
                      edge.targetId === activeHighlightId);
                  const stroke = isConnected
                    ? "var(--color-signal)"
                    : edge.kind === "winner"
                      ? "var(--color-edge-win)"
                      : "var(--color-edge-lose)";

                  return (
                    <g key={edge.id}>
                      <path
                        d={edge.path}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={isConnected ? 2.5 : 1.75}
                        strokeDasharray={
                          edge.kind === "loser" ? "5 4" : undefined
                        }
                        opacity={
                          activeHighlightId && !isConnected ? 0.35 : 0.9
                        }
                      />
                      <circle
                        cx={edge.labelX + 14}
                        cy={edge.labelY + 6}
                        r={3}
                        fill={stroke}
                      />
                    </g>
                  );
                })}
              </svg>

              {/* Positioned Match Cards */}
              {layout.nodes.map((node) => (
                <div
                  key={node.match.id}
                  style={{
                    left: node.x,
                    top: node.y,
                    width: CARD_W,
                  }}
                  onMouseEnter={() => setHoveredMatchId(node.match.id)}
                  onMouseLeave={() => setHoveredMatchId(null)}
                  className="absolute"
                >
                  <MatchCardContent
                    match={node.match}
                    teamMap={teamMap}
                    matchMap={matchMap}
                    isSelected={selectedMatchId === node.match.id}
                    onSelect={() => onSelectMatch(node.match.id)}
                    statusLabel={statusText(node.match.status)}
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    );
  };

  const renderRoundGrid = (
    title: string,
    rounds: Array<{ round: number; items: MatchWithGames[] }>,
  ) => {
    if (rounds.length === 0) return null;
    return (
      <section className="rounded border border-arena-rule bg-arena-panel p-4">
        <div className="mb-4 flex items-center justify-between border-b border-arena-rule pb-2.5">
          <h3 className="font-display-arena text-xl text-arena-ink">
            {title}
          </h3>
          <span className="text-xs text-arena-muted">
            {t("bracket.matchesCount", {
              count: rounds.reduce((s, r) => s + r.items.length, 0),
            })}
          </span>
        </div>
        <div className="space-y-6">
          {rounds.map((col) => (
            <div key={col.round}>
              <div className="mb-2.5 text-xs font-medium text-arena-muted">
                {t("bracket.roundLabel", { round: col.round })}
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {col.items.map((m) => (
                  <MatchCardContent
                    key={m.id}
                    match={m}
                    teamMap={teamMap}
                    matchMap={matchMap}
                    isSelected={selectedMatchId === m.id}
                    onSelect={() => onSelectMatch(m.id)}
                    compact
                    statusLabel={statusText(m.status)}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
    );
  };

  const hasGraph =
    upperGraph.nodes.length > 0 ||
    losersGraph.nodes.length > 0 ||
    customGraph.nodes.length > 0;

  return (
    <div className="space-y-6">
      {hasGraph && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-arena-rule bg-arena-panel px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-4 text-arena-muted">
            <span className="inline-flex items-center gap-2">
              <span className="inline-block h-0.5 w-5 bg-edge-win" />
              {t("bracket.winnerPath")}
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="inline-block h-0.5 w-5 border-t-2 border-dashed border-edge-lose" />
              {t("bracket.loserDrop")}
            </span>
            <span className="inline-flex items-center gap-1.5 text-arena-ink-2">
              {t("bracket.traceHint")}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.65, Number((z - 0.15).toFixed(2))))}
              aria-label="Zoom out bracket"
              className="rounded border border-arena-rule bg-arena-card p-1.5 text-arena-ink-2 hover:bg-arena-elevated"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="w-12 text-center font-mono text-xs text-arena-ink-2">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(1.3, Number((z + 0.15).toFixed(2))))}
              aria-label="Zoom in bracket"
              className="rounded border border-arena-rule bg-arena-card p-1.5 text-arena-ink-2 hover:bg-arena-elevated"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {renderGraphSection(t("bracket.main"), upperGraph)}
      {renderGraphSection(t("bracket.losers"), losersGraph)}
      {renderGraphSection(t("bracket.custom"), customGraph)}
      {renderRoundGrid(t("bracket.groups"), groupRounds)}
      {renderRoundGrid(t("bracket.swiss"), swissRounds)}
    </div>
  );
}
