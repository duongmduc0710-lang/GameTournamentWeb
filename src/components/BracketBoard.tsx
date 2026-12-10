"use client";

import { useMemo, useState } from "react";
import { Pencil, Play, Trash2, ZoomIn, ZoomOut } from "lucide-react";
import type { BracketSection } from "@/db/schema";
import type { MatchWithGames, TeamWithMembers } from "@/lib/tournament-service";
import { useI18n } from "./I18nProvider";

interface BracketBoardProps {
  matches: MatchWithGames[];
  teams: TeamWithMembers[];
  selectedMatchId: string | null;
  onSelectMatch: (matchId: string) => void;
  isAdmin: boolean;
  editMode?: boolean;
  onToggleEditMode?: () => void;
  onSwapSlots?: (
    matchAId: string,
    slotA: "A" | "B",
    matchBId: string,
    slotB: "A" | "B",
  ) => Promise<void>;
  onReroute?: (
    matchId: string,
    branch: "winner" | "loser",
    nextMatchId: string | null,
    nextSlot: "A" | "B" | null,
  ) => Promise<void>;
  onBulkRoundBestOf?: (
    stageId: string,
    bracketSection: BracketSection,
    round: number,
    bestOf: number,
  ) => Promise<void>;
  onDeleteMatch?: (matchId: string) => Promise<void>;
  busy?: boolean;
}

const CARD_W = 264;
const CARD_H = 114;
const EDIT_CARD_H = 148;
const COL_GAP = 64;
const ROW_GAP = 22;
const PAD_X = 20;
const HEADER_H = 42;

function createsGraphCycle(
  matches: MatchWithGames[],
  sourceMatchId: string,
  targetMatchId: string,
): boolean {
  if (sourceMatchId === targetMatchId) return true;
  const byId = new Map(matches.map((m) => [m.id, m]));
  const visited = new Set<string>();
  const queue: string[] = [targetMatchId];
  while (queue.length > 0) {
    const curId = queue.shift()!;
    if (curId === sourceMatchId) return true;
    if (visited.has(curId)) continue;
    visited.add(curId);
    const node = byId.get(curId);
    if (!node) continue;
    if (node.winnerNextMatchId) queue.push(node.winnerNextMatchId);
    if (node.loserNextMatchId) queue.push(node.loserNextMatchId);
  }
  return false;
}

const SWAPPABLE_STATUSES = new Set(["pending", "ready", "bye"]);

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

function buildGraphLayout(
  sectionMatches: MatchWithGames[],
  cardHeight: number,
) {
  if (sectionMatches.length === 0) {
    return {
      nodes: [] as PositionedNode[],
      edges: [] as SvgEdge[],
      rounds: [] as Array<{ colIdx: number; round: number; x: number; count: number }>,
      width: 600,
      height: 240,
    };
  }

  // Group into ordered columns by round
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
      let desiredY = HEADER_H + idx * (cardHeight + ROW_GAP);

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
      prevBottom = y + cardHeight;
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
        node.y + (t.kind === "winner" ? cardHeight * 0.42 : cardHeight * 0.72);
      const endX = dst.x;
      const endY =
        dst.y + (t.slot === "A" ? cardHeight * 0.38 : cardHeight * 0.72);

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
        const detourY = Math.max(node.y, dst.y) + cardHeight + 16;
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
  const maxY = Math.max(...nodes.map((n) => n.y + cardHeight), 200);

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
  editMode,
  swapSource,
  wireSource,
  isValidWireTarget,
  busy,
  onClickSlotForSwap,
  onStartWire,
  onCompleteWire,
  onCancelWire,
  onDeleteMatch,
  labels,
}: {
  match: MatchWithGames;
  teamMap: Map<string, TeamWithMembers>;
  matchMap: Map<string, MatchWithGames>;
  isSelected: boolean;
  onSelect: () => void;
  compact?: boolean;
  statusLabel: string;
  editMode: boolean;
  swapSource: { matchId: string; slot: "A" | "B" } | null;
  wireSource: { matchId: string; branch: "winner" | "loser" } | null;
  isValidWireTarget: boolean;
  busy?: boolean;
  onClickSlotForSwap: (matchId: string, slot: "A" | "B", code: string) => void;
  onStartWire: (matchId: string, branch: "winner" | "loser", code: string) => void;
  onCompleteWire: (targetMatchId: string, targetSlot: "A" | "B") => void;
  onCancelWire: () => void;
  onDeleteMatch?: (matchId: string) => void;
  labels: {
    wireWin: string;
    wireLoss: string;
    cancelWire: string;
    toSlotA: string;
    toSlotB: string;
    deleteNode: string;
  };
}) {
  const teamA = match.sideATeamId ? teamMap.get(match.sideATeamId) : undefined;
  const teamB = match.sideBTeamId ? teamMap.get(match.sideBTeamId) : undefined;
  const winNext = match.winnerNextMatchId
    ? matchMap.get(match.winnerNextMatchId)
    : undefined;
  const loseNext = match.loserNextMatchId
    ? matchMap.get(match.loserNextMatchId)
    : undefined;

  const canSwap = editMode && SWAPPABLE_STATUSES.has(match.status);
  const canDelete = editMode && SWAPPABLE_STATUSES.has(match.status) && Boolean(onDeleteMatch);
  const isWireOrigin = wireSource?.matchId === match.id;
  const isDimmedForWire = Boolean(wireSource && !isWireOrigin && !isValidWireTarget);

  const cardSurfaceClass = `flex w-full flex-col justify-between whitespace-nowrap rounded border text-left transition-colors ${
    editMode
      ? compact
        ? "min-h-[144px]"
        : "h-[148px]"
      : compact
        ? "min-h-[108px]"
        : "h-[114px]"
  } ${
    isSelected
      ? "border-signal bg-arena-elevated ring-2 ring-signal/40"
      : "border-arena-rule bg-arena-card hover:border-arena-rule-strong hover:bg-arena-elevated"
  } ${isDimmedForWire ? "opacity-45" : ""}`;

  const topStrip = (
    <span className="flex items-center justify-between border-b border-arena-rule px-2.5 py-1 text-xs">
      <span className="flex items-center gap-1.5">
        {editMode ? (
          <button
            type="button"
            onClick={onSelect}
            className="font-mono text-[11px] font-semibold text-signal hover:underline"
          >
            {match.code}
          </button>
        ) : (
          <span className="font-mono text-[11px] font-semibold text-arena-ink">
            {match.code}
          </span>
        )}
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
      </span>
      <span className="flex items-center gap-1">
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
        {canDelete && onDeleteMatch && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onDeleteMatch(match.id)}
            aria-label={`${labels.deleteNode} ${match.code}`}
            title={labels.deleteNode}
            className="rounded p-0.5 text-arena-muted hover:bg-danger-soft hover:text-danger disabled:opacity-40"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        )}
      </span>
    </span>
  );

  const teamRows = (
    <span className="block divide-y divide-arena-rule/70">
      {[
        {
          slot: "A" as const,
          team: teamA,
          score: match.sideAScore,
          isWinner:
            match.winnerTeamId !== null &&
            match.winnerTeamId === match.sideATeamId,
        },
        {
          slot: "B" as const,
          team: teamB,
          score: match.sideBScore,
          isWinner:
            match.winnerTeamId !== null &&
            match.winnerTeamId === match.sideBTeamId,
        },
      ].map((side) => {
        const isSwapPicked =
          swapSource?.matchId === match.id && swapSource?.slot === side.slot;
        const rowContent = (
          <>
            <span className="flex min-w-0 items-center gap-1.5">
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
            </span>
            <span
              className={`ml-2 shrink-0 rounded px-1.5 py-0.5 font-display-arena text-base tabular-nums ${
                side.isWinner
                  ? "bg-live text-live-ink"
                  : "bg-arena-panel text-arena-ink"
              }`}
            >
              {side.score}
            </span>
          </>
        );

        if (canSwap && !wireSource) {
          return (
            <button
              key={side.slot}
              type="button"
              disabled={busy}
              onClick={() => onClickSlotForSwap(match.id, side.slot, match.code)}
              className={`flex w-full items-center justify-between px-2.5 py-1.5 text-left text-xs transition-colors ${
                isSwapPicked
                  ? "bg-signal-soft font-semibold text-signal ring-1 ring-inset ring-signal"
                  : side.isWinner
                    ? "bg-live-soft/80 font-semibold text-arena-ink hover:bg-signal-soft/40"
                    : "text-arena-ink-2 hover:bg-signal-soft/40"
              }`}
            >
              {rowContent}
            </button>
          );
        }

        return (
          <span
            key={side.slot}
            className={`flex items-center justify-between px-2.5 py-1.5 text-xs ${
              side.isWinner
                ? "bg-live-soft/80 font-semibold text-arena-ink"
                : "text-arena-ink-2"
            }`}
          >
            {rowContent}
          </span>
        );
      })}
    </span>
  );

  const footerStrip = editMode ? (
    <div className="flex items-center justify-between gap-1 border-t border-arena-rule/70 bg-arena-panel/60 px-2 py-1 text-[10px]">
      {wireSource ? (
        isWireOrigin ? (
          <button
            type="button"
            onClick={onCancelWire}
            className="w-full rounded bg-warn-soft px-2 py-0.5 font-semibold text-warn hover:opacity-90"
          >
            {labels.cancelWire}
          </button>
        ) : isValidWireTarget ? (
          <div className="flex w-full items-center gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => onCompleteWire(match.id, "A")}
              className="flex-1 rounded bg-signal px-2 py-0.5 font-semibold text-signal-ink hover:opacity-90 disabled:opacity-40"
            >
              {labels.toSlotA}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onCompleteWire(match.id, "B")}
              className="flex-1 rounded bg-signal px-2 py-0.5 font-semibold text-signal-ink hover:opacity-90 disabled:opacity-40"
            >
              {labels.toSlotB}
            </button>
          </div>
        ) : (
          <span className="truncate text-arena-muted">
            {winNext ? `Win to ${winNext.code} (${match.winnerNextSlot})` : "Finals path"}
          </span>
        )
      ) : (
        <div className="flex w-full items-center justify-between gap-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => onStartWire(match.id, "winner", match.code)}
            className="rounded bg-live-soft px-2 py-0.5 font-semibold text-edge-win hover:opacity-90 disabled:opacity-40"
          >
            {labels.wireWin}
            {winNext ? `: ${winNext.code}` : ""}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onStartWire(match.id, "loser", match.code)}
            className="rounded bg-warn-soft px-2 py-0.5 font-semibold text-warn hover:opacity-90 disabled:opacity-40"
          >
            {labels.wireLoss}
            {loseNext ? `: ${loseNext.code}` : ""}
          </button>
        </div>
      )}
    </div>
  ) : (
    <span className="flex items-center justify-between border-t border-arena-rule/70 bg-arena-panel/60 px-2.5 py-0.5 text-[10px] text-arena-muted">
      <span className="truncate">
        {winNext ? `Win to ${winNext.code} (${match.winnerNextSlot})` : "Finals path"}
      </span>
      {loseNext && (
        <span className="ml-2 shrink-0 text-warn">
          Loss to {loseNext.code} ({match.loserNextSlot})
        </span>
      )}
    </span>
  );

  if (editMode) {
    return (
      <div
        role="region"
        aria-label={`Edit match ${match.code}`}
        className={cardSurfaceClass}
      >
        {topStrip}
        {teamRows}
        {footerStrip}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-label={`Inspect match ${match.code}`}
      className={cardSurfaceClass}
    >
      {topStrip}
      {teamRows}
      {footerStrip}
    </button>
  );
}

export function BracketBoard({
  matches,
  teams,
  selectedMatchId,
  onSelectMatch,
  isAdmin,
  editMode = false,
  onToggleEditMode,
  onSwapSlots,
  onReroute,
  onBulkRoundBestOf,
  onDeleteMatch,
  busy,
}: BracketBoardProps) {
  const { t } = useI18n();
  const [zoom, setZoom] = useState(1);
  const [hoveredMatchId, setHoveredMatchId] = useState<string | null>(null);
  const [swapSource, setSwapSource] = useState<{
    matchId: string;
    slot: "A" | "B";
    code: string;
  } | null>(null);
  const [wireSource, setWireSource] = useState<{
    matchId: string;
    branch: "winner" | "loser";
    code: string;
  } | null>(null);

  const isEditActive = isAdmin && editMode;
  const activeCardH = isEditActive ? EDIT_CARD_H : CARD_H;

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
        upperGraph: buildGraphLayout(upperCombined, activeCardH),
        losersGraph: buildGraphLayout(losers, activeCardH),
        customGraph: buildGraphLayout(custom, activeCardH),
        groupRounds: toSortedRounds(groupByRound),
        swissRounds: toSortedRounds(swissByRound),
      };
    }, [matches, activeCardH]);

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

  const editLabels = {
    wireWin: t("bracket.wireWin"),
    wireLoss: t("bracket.wireLoss"),
    cancelWire: t("bracket.cancelWire"),
    toSlotA: t("bracket.toSlotA"),
    toSlotB: t("bracket.toSlotB"),
    deleteNode: t("bracket.deleteNode"),
  };

  async function handleClickSlotForSwap(
    matchId: string,
    slot: "A" | "B",
    code: string,
  ) {
    if (!onSwapSlots) return;
    if (!swapSource) {
      setSwapSource({ matchId, slot, code });
      return;
    }
    if (swapSource.matchId === matchId && swapSource.slot === slot) {
      setSwapSource(null);
      return;
    }
    const prev = swapSource;
    setSwapSource(null);
    await onSwapSlots(prev.matchId, prev.slot, matchId, slot);
  }

  function handleStartWire(
    matchId: string,
    branch: "winner" | "loser",
    code: string,
  ) {
    setSwapSource(null);
    setWireSource({ matchId, branch, code });
  }

  async function handleCompleteWire(
    targetMatchId: string,
    targetSlot: "A" | "B",
  ) {
    if (!wireSource || !onReroute) return;
    const src = wireSource;
    setWireSource(null);
    await onReroute(src.matchId, src.branch, targetMatchId, targetSlot);
  }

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
              {layout.rounds.map((r) => {
                const colNodes = layout.nodes.filter((n) => n.colIdx === r.colIdx);
                const firstOrig = colNodes[0]
                  ? matchMap.get(colNodes[0].match.id)
                  : undefined;
                const sameSectionAndRound =
                  Boolean(firstOrig) &&
                  colNodes.every((n) => {
                    const real = matchMap.get(n.match.id);
                    return (
                      real &&
                      real.bracketSection === firstOrig!.bracketSection &&
                      real.round === firstOrig!.round
                    );
                  });

                return (
                  <div
                    key={r.colIdx}
                    style={{ left: r.x, top: 4, width: CARD_W }}
                    className="absolute flex items-center justify-between gap-2 border-b border-arena-rule pb-1 text-xs font-medium text-arena-muted"
                  >
                    <span>{t("bracket.roundLabel", { round: r.round })}</span>
                    <div className="flex items-center gap-1.5">
                      {isEditActive &&
                        onBulkRoundBestOf &&
                        sameSectionAndRound &&
                        firstOrig && (
                          <select
                            aria-label={`Series format for Round ${r.round}`}
                            disabled={busy}
                            value={firstOrig.bestOf}
                            onChange={(e) =>
                              onBulkRoundBestOf(
                                firstOrig.stageId,
                                firstOrig.bracketSection,
                                firstOrig.round,
                                Number(e.target.value),
                              )
                            }
                            className="rounded bg-arena-card px-1.5 py-0.5 text-[11px] font-semibold text-arena-ink"
                          >
                            {[1, 3, 5, 7].map((n) => (
                              <option key={n} value={n}>
                                Bo{n}
                              </option>
                            ))}
                          </select>
                        )}
                      <span className="font-mono text-[11px]">{r.count}</span>
                    </div>
                  </div>
                );
              })}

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
              {layout.nodes.map((node) => {
                const validTarget =
                  Boolean(wireSource) &&
                  wireSource!.matchId !== node.match.id &&
                  !createsGraphCycle(matches, wireSource!.matchId, node.match.id);

                return (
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
                      editMode={isEditActive}
                      swapSource={swapSource}
                      wireSource={wireSource}
                      isValidWireTarget={validTarget}
                      busy={busy}
                      onClickSlotForSwap={handleClickSlotForSwap}
                      onStartWire={handleStartWire}
                      onCompleteWire={handleCompleteWire}
                      onCancelWire={() => setWireSource(null)}
                      onDeleteMatch={onDeleteMatch}
                      labels={editLabels}
                    />
                  </div>
                );
              })}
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
          {rounds.map((col) => {
            const firstMatch = col.items[0];
            return (
              <div key={col.round}>
                <div className="mb-2.5 flex items-center justify-between text-xs font-medium text-arena-muted">
                  <span>{t("bracket.roundLabel", { round: col.round })}</span>
                  {isEditActive && onBulkRoundBestOf && firstMatch && (
                    <select
                      aria-label={`Series format for Round ${col.round}`}
                      disabled={busy}
                      value={firstMatch.bestOf}
                      onChange={(e) =>
                        onBulkRoundBestOf(
                          firstMatch.stageId,
                          firstMatch.bracketSection,
                          firstMatch.round,
                          Number(e.target.value),
                        )
                      }
                      className="rounded bg-arena-card px-2 py-0.5 text-[11px] font-semibold text-arena-ink"
                    >
                      {[1, 3, 5, 7].map((n) => (
                        <option key={n} value={n}>
                          Bo{n}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {col.items.map((m) => {
                    const validTarget =
                      Boolean(wireSource) &&
                      wireSource!.matchId !== m.id &&
                      !createsGraphCycle(matches, wireSource!.matchId, m.id);
                    return (
                      <MatchCardContent
                        key={m.id}
                        match={m}
                        teamMap={teamMap}
                        matchMap={matchMap}
                        isSelected={selectedMatchId === m.id}
                        onSelect={() => onSelectMatch(m.id)}
                        compact
                        statusLabel={statusText(m.status)}
                        editMode={isEditActive}
                        swapSource={swapSource}
                        wireSource={wireSource}
                        isValidWireTarget={validTarget}
                        busy={busy}
                        onClickSlotForSwap={handleClickSlotForSwap}
                        onStartWire={handleStartWire}
                        onCompleteWire={handleCompleteWire}
                        onCancelWire={() => setWireSource(null)}
                        onDeleteMatch={onDeleteMatch}
                        labels={editLabels}
                      />
                    );
                  })}
                </div>
              </div>
            );
          })}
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
      {(hasGraph || isAdmin) && (
        <div className="space-y-2 rounded border border-arena-rule bg-arena-panel px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4 text-arena-muted">
              {hasGraph && (
                <>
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
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isAdmin && onToggleEditMode && (
                <div className="inline-flex items-center gap-1 rounded bg-arena-card p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (editMode) {
                        setSwapSource(null);
                        setWireSource(null);
                        onToggleEditMode();
                      }
                    }}
                    className={`inline-flex items-center gap-1 whitespace-nowrap rounded px-2.5 py-1 text-[11px] font-semibold ${
                      !isEditActive
                        ? "bg-live text-live-ink"
                        : "text-arena-muted hover:text-arena-ink"
                    }`}
                  >
                    <Play className="h-3 w-3" />
                    {t("bracket.modeLive")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!editMode) {
                        onToggleEditMode();
                      }
                    }}
                    className={`inline-flex items-center gap-1 whitespace-nowrap rounded px-2.5 py-1 text-[11px] font-semibold ${
                      isEditActive
                        ? "bg-signal text-signal-ink"
                        : "text-arena-muted hover:text-arena-ink"
                    }`}
                  >
                    <Pencil className="h-3 w-3" />
                    {t("bracket.modeEdit")}
                  </button>
                </div>
              )}

              {hasGraph && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setZoom((z) => Math.max(0.65, Number((z - 0.15).toFixed(2))))
                    }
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
                    onClick={() =>
                      setZoom((z) => Math.min(1.3, Number((z + 0.15).toFixed(2))))
                    }
                    aria-label="Zoom in bracket"
                    className="rounded border border-arena-rule bg-arena-card p-1.5 text-arena-ink-2 hover:bg-arena-elevated"
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {isEditActive && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-arena-rule pt-2 text-xs">
              <span className="text-arena-ink-2">
                {wireSource
                  ? `${wireSource.branch === "winner" ? t("bracket.wireWin") : t("bracket.wireLoss")}: ${wireSource.code}`
                  : swapSource
                    ? t("bracket.swapSelected", {
                        code: swapSource.code,
                        slot: swapSource.slot,
                      })
                    : t("bracket.editHint")}
              </span>
              {(wireSource || swapSource) && (
                <button
                  type="button"
                  onClick={() => {
                    setWireSource(null);
                    setSwapSource(null);
                  }}
                  className="rounded bg-warn-soft px-2 py-0.5 text-[11px] font-semibold text-warn"
                >
                  {t("bracket.cancelWire")}
                </button>
              )}
            </div>
          )}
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
