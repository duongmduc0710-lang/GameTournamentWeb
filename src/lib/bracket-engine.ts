import crypto from "node:crypto";
import type {
  BracketSection,
  FormatType,
  MatchStatus,
  SlotSide,
} from "@/db/schema";

export interface EngineTeam {
  id: string;
  seed: number;
  name: string;
  tag: string;
  checkedIn: boolean;
}

export interface EngineMatch {
  id: string;
  tournamentId: string;
  stageId: string;
  code: string;
  bracketSection: BracketSection;
  round: number;
  position: number;
  bestOf: number;
  ruleOverride: string | null;
  status: MatchStatus;
  sideATeamId: string | null;
  sideBTeamId: string | null;
  sideAScore: number;
  sideBScore: number;
  winnerTeamId: string | null;
  loserTeamId: string | null;
  isBye: boolean;
  winnerNextMatchId: string | null;
  winnerNextSlot: SlotSide | null;
  loserNextMatchId: string | null;
  loserNextSlot: SlotSide | null;
  scheduledAt: string | null;
  updatedAt: string;
}

export interface CascadeConflict {
  matchId: string;
  matchCode: string;
  status: MatchStatus;
  reason: string;
}

export interface EngineMutationResult {
  ok: boolean;
  matches: EngineMatch[];
  conflicts: CascadeConflict[];
  changedMatchIds: string[];
}

export interface BracketGenerationOptions {
  includeThirdPlace?: boolean;
  grandFinalsReset?: boolean;
  doubleRoundRobin?: boolean;
  finalsBestOf?: number;
}

export function newId(): string {
  return crypto.randomUUID();
}

export function nextPowerOf2(n: number): number {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

/**
 * Standard tournament seed bracket order so Seed 1 & Seed 2 sit on opposite halves
 * and top seeds meet as late as possible.
 * Example for 8: [1, 8, 4, 5, 2, 7, 3, 6]
 */
export function computeSeedOrder(bracketSize: number): number[] {
  let order = [1, 2];
  while (order.length < bracketSize) {
    const nextSize = order.length * 2;
    const expanded: number[] = [];
    for (const seed of order) {
      expanded.push(seed);
      expanded.push(nextSize + 1 - seed);
    }
    order = expanded;
  }
  return order;
}

function deriveStatusFromTeams(
  sideATeamId: string | null,
  sideBTeamId: string | null,
  currentStatus: MatchStatus,
): MatchStatus {
  if (
    currentStatus === "completed" ||
    currentStatus === "live" ||
    currentStatus === "disputed"
  ) {
    return currentStatus;
  }
  if (sideATeamId && sideBTeamId) return "ready";
  return "pending";
}

function makeBaseMatch(params: {
  tournamentId: string;
  stageId: string;
  code: string;
  bracketSection: BracketSection;
  round: number;
  position: number;
  bestOf: number;
  ruleOverride?: string | null;
  now: string;
}): EngineMatch {
  return {
    id: newId(),
    tournamentId: params.tournamentId,
    stageId: params.stageId,
    code: params.code,
    bracketSection: params.bracketSection,
    round: params.round,
    position: params.position,
    bestOf: params.bestOf,
    ruleOverride: params.ruleOverride ?? null,
    status: "pending",
    sideATeamId: null,
    sideBTeamId: null,
    sideAScore: 0,
    sideBScore: 0,
    winnerTeamId: null,
    loserTeamId: null,
    isBye: false,
    winnerNextMatchId: null,
    winnerNextSlot: null,
    loserNextMatchId: null,
    loserNextSlot: null,
    scheduledAt: null,
    updatedAt: params.now,
  };
}

function isConditionalResetMatch(m: EngineMatch): boolean {
  return m.code === "GF-R";
}

/**
 * Fixed-point pass that resolves Round 1 byes and unreachable/dead feeders
 * across Winners and Losers brackets (e.g., 5-, 6-, 7-team Double Elimination).
 */
export function resolveByesAndAdvance(
  matches: EngineMatch[],
  changedMatchIds?: Set<string>,
): EngineMatch[] {
  const map = new Map(matches.map((m) => [m.id, { ...m }]));

  // Build incoming feeder lookup once per iteration
  let changed = true;
  let guard = 0;

  while (changed && guard < 32) {
    changed = false;
    guard++;

    const incomingWinners = new Map<string, EngineMatch[]>();
    const incomingLosers = new Map<string, EngineMatch[]>();

    for (const src of map.values()) {
      if (src.winnerNextMatchId && src.winnerNextSlot) {
        const key = `${src.winnerNextMatchId}:${src.winnerNextSlot}`;
        const list = incomingWinners.get(key) ?? [];
        list.push(src);
        incomingWinners.set(key, list);
      }
      if (src.loserNextMatchId && src.loserNextSlot) {
        const key = `${src.loserNextMatchId}:${src.loserNextSlot}`;
        const list = incomingLosers.get(key) ?? [];
        list.push(src);
        incomingLosers.set(key, list);
      }
    }

    const hasLiveFeeder = (m: EngineMatch, slot: SlotSide): boolean => {
      const assigned = slot === "A" ? m.sideATeamId : m.sideBTeamId;
      if (assigned) return true;

      const key = `${m.id}:${slot}`;
      const wFeeders = incomingWinners.get(key) ?? [];
      for (const f of wFeeders) {
        // An empty bye never produces a winner; all other matches can produce a winner
        if (!(f.isBye && !f.winnerTeamId)) return true;
      }

      const lFeeders = incomingLosers.get(key) ?? [];
      for (const f of lFeeders) {
        // A bye match never produces a loser
        if (!f.isBye) return true;
      }

      return false;
    };

    const sorted = [...map.values()].sort(
      (a, b) => a.round - b.round || a.position - b.position,
    );

    for (const current of sorted) {
      if (
        current.bracketSection === "group" ||
        current.bracketSection === "swiss" ||
        current.bracketSection === "custom" ||
        isConditionalResetMatch(current)
      ) {
        continue;
      }

      if (current.status === "completed" || current.status === "live" || current.status === "disputed") {
        continue;
      }

      const keyA = `${current.id}:A`;
      const keyB = `${current.id}:B`;
      const hasDeclaredFeeders =
        (incomingWinners.get(keyA)?.length ?? 0) > 0 ||
        (incomingLosers.get(keyA)?.length ?? 0) > 0 ||
        (incomingWinners.get(keyB)?.length ?? 0) > 0 ||
        (incomingLosers.get(keyB)?.length ?? 0) > 0;

      // Only resolve byes on Round 1 Winners matches or matches fed by upstream bracket links
      if (!(current.round === 1 && current.bracketSection === "winners") && !hasDeclaredFeeders) {
        continue;
      }

      const liveA = hasLiveFeeder(current, "A");
      const liveB = hasLiveFeeder(current, "B");

      if (!liveA && !liveB) {
        if (!current.isBye || current.status !== "bye" || current.winnerTeamId !== null) {
          current.isBye = true;
          current.status = "bye";
          current.winnerTeamId = null;
          current.loserTeamId = null;
          changedMatchIds?.add(current.id);
          changed = true;
        }
        continue;
      }

      // Single-feeder pass-through bye
      if ((liveA && !liveB) || (!liveA && liveB)) {
        const waitingWinner = liveA ? current.sideATeamId : current.sideBTeamId;
        if (
          !current.isBye ||
          current.status !== "bye" ||
          current.winnerTeamId !== waitingWinner
        ) {
          current.isBye = true;
          current.status = "bye";
          current.winnerTeamId = waitingWinner;
          current.loserTeamId = null;
          changedMatchIds?.add(current.id);
          changed = true;
        }

        if (waitingWinner && current.winnerNextMatchId && current.winnerNextSlot) {
          const nextMatch = map.get(current.winnerNextMatchId);
          if (nextMatch && nextMatch.status !== "completed" && nextMatch.status !== "live") {
            const existing =
              current.winnerNextSlot === "A"
                ? nextMatch.sideATeamId
                : nextMatch.sideBTeamId;
            if (existing !== waitingWinner) {
              if (current.winnerNextSlot === "A") nextMatch.sideATeamId = waitingWinner;
              else nextMatch.sideBTeamId = waitingWinner;
              if (!nextMatch.isBye) {
                nextMatch.status = deriveStatusFromTeams(
                  nextMatch.sideATeamId,
                  nextMatch.sideBTeamId,
                  nextMatch.status,
                );
              }
              changedMatchIds?.add(nextMatch.id);
              changed = true;
            }
          }
        }
        continue;
      }

      // Both slots have live feeders -> ensure non-bye status
      const nextStatus = deriveStatusFromTeams(
        current.sideATeamId,
        current.sideBTeamId,
        current.status === "bye" ? "pending" : current.status,
      );
      if (current.isBye || current.status !== nextStatus) {
        current.isBye = false;
        current.status = nextStatus;
        changedMatchIds?.add(current.id);
        changed = true;
      }
    }
  }

  return [...map.values()];
}

export function generateSingleElimination(params: {
  tournamentId: string;
  stageId: string;
  teams: EngineTeam[];
  bestOf: number;
  options?: BracketGenerationOptions;
  now?: string;
}): EngineMatch[] {
  const now = params.now ?? new Date().toISOString();
  const sortedTeams = [...params.teams].sort((a, b) => a.seed - b.seed);
  if (sortedTeams.length < 2) {
    throw new Error("At least 2 teams are required to generate a bracket.");
  }

  const size = nextPowerOf2(sortedTeams.length);
  const totalRounds = Math.log2(size);
  const seedOrder = computeSeedOrder(size);
  const bySeed = new Map(sortedTeams.map((t, idx) => [idx + 1, t]));
  const finalsBestOf = params.options?.finalsBestOf ?? params.bestOf;

  const rounds: EngineMatch[][] = [];
  for (let r = 1; r <= totalRounds; r++) {
    const matchCount = size / 2 ** r;
    const roundMatches: EngineMatch[] = [];
    for (let pos = 0; pos < matchCount; pos++) {
      const isFinal = r === totalRounds;
      const code = isFinal
        ? "GF"
        : totalRounds >= 2 && r === totalRounds - 1
          ? `SF-${pos + 1}`
          : `R${r}-M${pos + 1}`;
      roundMatches.push(
        makeBaseMatch({
          tournamentId: params.tournamentId,
          stageId: params.stageId,
          code,
          bracketSection: isFinal ? "grand_final" : "winners",
          round: r,
          position: pos + 1,
          bestOf: isFinal ? finalsBestOf : params.bestOf,
          now,
        }),
      );
    }
    rounds.push(roundMatches);
  }

  // Wire winner progression
  for (let r = 0; r < rounds.length - 1; r++) {
    const currentRound = rounds[r];
    const nextRound = rounds[r + 1];
    for (let i = 0; i < currentRound.length; i++) {
      const target = nextRound[Math.floor(i / 2)];
      currentRound[i].winnerNextMatchId = target.id;
      currentRound[i].winnerNextSlot = i % 2 === 0 ? "A" : "B";
    }
  }

  // Optional 3rd-place playoff from Semifinal losers
  const extraMatches: EngineMatch[] = [];
  if (params.options?.includeThirdPlace && totalRounds >= 2) {
    const semis = rounds[totalRounds - 2];
    if (semis.length === 2) {
      const thirdPlace = makeBaseMatch({
        tournamentId: params.tournamentId,
        stageId: params.stageId,
        code: "3RD",
        bracketSection: "grand_final",
        round: totalRounds,
        position: 2,
        bestOf: finalsBestOf,
        ruleOverride: "3rd-place decider",
        now,
      });
      semis[0].loserNextMatchId = thirdPlace.id;
      semis[0].loserNextSlot = "A";
      semis[1].loserNextMatchId = thirdPlace.id;
      semis[1].loserNextSlot = "B";
      extraMatches.push(thirdPlace);
    }
  }

  // Place seeded teams into Round 1
  const round1 = rounds[0];
  for (let i = 0; i < round1.length; i++) {
    const seedA = seedOrder[i * 2];
    const seedB = seedOrder[i * 2 + 1];
    round1[i].sideATeamId = bySeed.get(seedA)?.id ?? null;
    round1[i].sideBTeamId = bySeed.get(seedB)?.id ?? null;
  }

  return resolveByesAndAdvance([...rounds.flat(), ...extraMatches]);
}

export function generateDoubleElimination(params: {
  tournamentId: string;
  stageId: string;
  teams: EngineTeam[];
  bestOf: number;
  options?: BracketGenerationOptions;
  now?: string;
}): EngineMatch[] {
  const now = params.now ?? new Date().toISOString();
  const sortedTeams = [...params.teams].sort((a, b) => a.seed - b.seed);
  if (sortedTeams.length < 3) {
    return generateSingleElimination(params);
  }

  const size = nextPowerOf2(sortedTeams.length);
  const k = Math.log2(size);
  const seedOrder = computeSeedOrder(size);
  const bySeed = new Map(sortedTeams.map((t, idx) => [idx + 1, t]));
  const finalsBestOf = params.options?.finalsBestOf ?? params.bestOf;
  const includeReset = params.options?.grandFinalsReset ?? true;

  // Winners Bracket rounds 1..k
  const wbRounds: EngineMatch[][] = [];
  for (let r = 1; r <= k; r++) {
    const count = size / 2 ** r;
    const arr: EngineMatch[] = [];
    for (let i = 0; i < count; i++) {
      arr.push(
        makeBaseMatch({
          tournamentId: params.tournamentId,
          stageId: params.stageId,
          code: r === k ? "WF" : `W${r}-${i + 1}`,
          bracketSection: "winners",
          round: r,
          position: i + 1,
          bestOf: r === k ? finalsBestOf : params.bestOf,
          now,
        }),
      );
    }
    wbRounds.push(arr);
  }

  for (let r = 0; r < wbRounds.length - 1; r++) {
    for (let i = 0; i < wbRounds[r].length; i++) {
      wbRounds[r][i].winnerNextMatchId = wbRounds[r + 1][Math.floor(i / 2)].id;
      wbRounds[r][i].winnerNextSlot = i % 2 === 0 ? "A" : "B";
    }
  }

  // Losers Bracket has 2*(k-1) rounds
  const lbRounds: EngineMatch[][] = [];
  const totalLbRounds = 2 * (k - 1);
  for (let lr = 1; lr <= totalLbRounds; lr++) {
    const pairIndex = Math.ceil(lr / 2);
    const count = size / 2 ** (pairIndex + 1);
    const arr: EngineMatch[] = [];
    for (let i = 0; i < count; i++) {
      arr.push(
        makeBaseMatch({
          tournamentId: params.tournamentId,
          stageId: params.stageId,
          code: lr === totalLbRounds ? "LF" : `L${lr}-${i + 1}`,
          bracketSection: "losers",
          round: lr,
          position: i + 1,
          bestOf: lr === totalLbRounds ? finalsBestOf : params.bestOf,
          now,
        }),
      );
    }
    lbRounds.push(arr);
  }

  // Wire LB winners forward
  for (let lr = 0; lr < lbRounds.length - 1; lr++) {
    const cur = lbRounds[lr];
    const nxt = lbRounds[lr + 1];
    if (cur.length === nxt.length) {
      for (let i = 0; i < cur.length; i++) {
        cur[i].winnerNextMatchId = nxt[i].id;
        cur[i].winnerNextSlot = "A";
      }
    } else {
      for (let i = 0; i < cur.length; i++) {
        cur[i].winnerNextMatchId = nxt[Math.floor(i / 2)].id;
        cur[i].winnerNextSlot = i % 2 === 0 ? "A" : "B";
      }
    }
  }

  // WB Round 1 losers -> LB Round 1 (paired)
  for (let i = 0; i < wbRounds[0].length; i++) {
    wbRounds[0][i].loserNextMatchId = lbRounds[0][Math.floor(i / 2)].id;
    wbRounds[0][i].loserNextSlot = i % 2 === 0 ? "A" : "B";
  }

  // WB Round r (r >= 2) losers -> LB drop-in round, reversed to prevent rematches
  for (let rIdx = 1; rIdx < wbRounds.length; rIdx++) {
    const lbTargetRoundIdx = 2 * rIdx - 1;
    const wbMatches = wbRounds[rIdx];
    const lbMatches = lbRounds[lbTargetRoundIdx];
    for (let i = 0; i < wbMatches.length; i++) {
      const flippedIdx = lbMatches.length - 1 - i;
      wbMatches[i].loserNextMatchId = lbMatches[flippedIdx].id;
      wbMatches[i].loserNextSlot = "B";
    }
  }

  const grandFinal = makeBaseMatch({
    tournamentId: params.tournamentId,
    stageId: params.stageId,
    code: "GF",
    bracketSection: "grand_final",
    round: k + 1,
    position: 1,
    bestOf: finalsBestOf,
    now,
  });

  const wbFinal = wbRounds[wbRounds.length - 1][0];
  const lbFinal = lbRounds[lbRounds.length - 1][0];
  wbFinal.winnerNextMatchId = grandFinal.id;
  wbFinal.winnerNextSlot = "A";
  lbFinal.winnerNextMatchId = grandFinal.id;
  lbFinal.winnerNextSlot = "B";

  const finalsMatches: EngineMatch[] = [grandFinal];
  if (includeReset) {
    const gfReset = makeBaseMatch({
      tournamentId: params.tournamentId,
      stageId: params.stageId,
      code: "GF-R",
      bracketSection: "grand_final",
      round: k + 2,
      position: 1,
      bestOf: finalsBestOf,
      ruleOverride: "Conditional reset (played only if Losers champion wins GF)",
      now,
    });
    grandFinal.winnerNextMatchId = gfReset.id;
    grandFinal.winnerNextSlot = "A";
    grandFinal.loserNextMatchId = gfReset.id;
    grandFinal.loserNextSlot = "B";
    finalsMatches.push(gfReset);
  }

  // Seed WB Round 1
  for (let i = 0; i < wbRounds[0].length; i++) {
    wbRounds[0][i].sideATeamId = bySeed.get(seedOrder[i * 2])?.id ?? null;
    wbRounds[0][i].sideBTeamId = bySeed.get(seedOrder[i * 2 + 1])?.id ?? null;
  }

  return resolveByesAndAdvance([
    ...wbRounds.flat(),
    ...lbRounds.flat(),
    ...finalsMatches,
  ]);
}

export function generateRoundRobin(params: {
  tournamentId: string;
  stageId: string;
  teams: EngineTeam[];
  bestOf: number;
  options?: BracketGenerationOptions;
  now?: string;
}): EngineMatch[] {
  const now = params.now ?? new Date().toISOString();
  const sorted = [...params.teams].sort((a, b) => a.seed - b.seed);
  if (sorted.length < 2) {
    throw new Error("At least 2 teams are required for Round Robin.");
  }

  const participants: (EngineTeam | null)[] = [...sorted];
  if (participants.length % 2 === 1) {
    participants.push(null);
  }

  const n = participants.length;
  const roundsCount = n - 1;
  const half = n / 2;
  const matches: EngineMatch[] = [];

  const rotating = participants.slice(1);
  const fixed = participants[0];

  for (let r = 1; r <= roundsCount; r++) {
    const row = [fixed, ...rotating];
    let pos = 1;
    for (let i = 0; i < half; i++) {
      const a = row[i];
      const b = row[n - 1 - i];
      if (!a || !b) continue;
      const m = makeBaseMatch({
        tournamentId: params.tournamentId,
        stageId: params.stageId,
        code: `RR-R${r}-${pos}`,
        bracketSection: "group",
        round: r,
        position: pos,
        bestOf: params.bestOf,
        now,
      });
      m.sideATeamId = a.id;
      m.sideBTeamId = b.id;
      m.status = "ready";
      matches.push(m);
      pos++;
    }
    const last = rotating.pop()!;
    rotating.unshift(last);
  }

  if (params.options?.doubleRoundRobin) {
    const firstLeg = [...matches];
    for (const m of firstLeg) {
      const rematchedRound = m.round + roundsCount;
      const rev = makeBaseMatch({
        tournamentId: params.tournamentId,
        stageId: params.stageId,
        code: `RR-R${rematchedRound}-${m.position}`,
        bracketSection: "group",
        round: rematchedRound,
        position: m.position,
        bestOf: params.bestOf,
        now,
      });
      rev.sideATeamId = m.sideBTeamId;
      rev.sideBTeamId = m.sideATeamId;
      rev.status = "ready";
      matches.push(rev);
    }
  }

  return matches;
}

export function generateSwissRound1(params: {
  tournamentId: string;
  stageId: string;
  teams: EngineTeam[];
  bestOf: number;
  now?: string;
}): EngineMatch[] {
  const now = params.now ?? new Date().toISOString();
  const sorted = [...params.teams].sort((a, b) => a.seed - b.seed);
  if (sorted.length < 2) {
    throw new Error("At least 2 teams are required for Swiss.");
  }

  const matches: EngineMatch[] = [];
  const hasOdd = sorted.length % 2 === 1;
  const pairable = hasOdd ? sorted.slice(0, -1) : sorted;
  const half = pairable.length / 2;

  for (let i = 0; i < half; i++) {
    const a = pairable[i];
    const b = pairable[i + half];
    const m = makeBaseMatch({
      tournamentId: params.tournamentId,
      stageId: params.stageId,
      code: `SW-R1-${i + 1}`,
      bracketSection: "swiss",
      round: 1,
      position: i + 1,
      bestOf: params.bestOf,
      now,
    });
    m.sideATeamId = a.id;
    m.sideBTeamId = b.id;
    m.status = "ready";
    matches.push(m);
  }

  if (hasOdd) {
    const byeTeam = sorted[sorted.length - 1];
    const byeMatch = makeBaseMatch({
      tournamentId: params.tournamentId,
      stageId: params.stageId,
      code: `SW-R1-BYE`,
      bracketSection: "swiss",
      round: 1,
      position: half + 1,
      bestOf: params.bestOf,
      now,
    });
    byeMatch.sideATeamId = byeTeam.id;
    byeMatch.isBye = true;
    byeMatch.status = "bye";
    byeMatch.winnerTeamId = byeTeam.id;
    matches.push(byeMatch);
  }

  return matches;
}

export interface TeamStanding {
  teamId: string;
  seed: number;
  name: string;
  tag: string;
  wins: number;
  losses: number;
  draws: number;
  gameWins: number;
  gameLosses: number;
  gameDiff: number;
  points: number;
  buchholz: number;
}

export function computeStandings(
  teams: EngineTeam[],
  matches: EngineMatch[],
): TeamStanding[] {
  const map = new Map<string, TeamStanding>();
  const opponents = new Map<string, string[]>();

  for (const t of teams) {
    map.set(t.id, {
      teamId: t.id,
      seed: t.seed,
      name: t.name,
      tag: t.tag,
      wins: 0,
      losses: 0,
      draws: 0,
      gameWins: 0,
      gameLosses: 0,
      gameDiff: 0,
      points: 0,
      buchholz: 0,
    });
    opponents.set(t.id, []);
  }

  for (const m of matches) {
    if (m.status !== "completed" && m.status !== "bye") continue;
    const a = m.sideATeamId ? map.get(m.sideATeamId) : undefined;
    const b = m.sideBTeamId ? map.get(m.sideBTeamId) : undefined;

    if (m.status === "bye" && a && !b && m.bracketSection === "swiss") {
      a.wins += 1;
      a.points += 3;
      continue;
    }
    if (!a || !b) continue;

    opponents.get(a.teamId)?.push(b.teamId);
    opponents.get(b.teamId)?.push(a.teamId);

    a.gameWins += m.sideAScore;
    a.gameLosses += m.sideBScore;
    b.gameWins += m.sideBScore;
    b.gameLosses += m.sideAScore;

    if (m.winnerTeamId === a.teamId) {
      a.wins += 1;
      a.points += 3;
      b.losses += 1;
    } else if (m.winnerTeamId === b.teamId) {
      b.wins += 1;
      b.points += 3;
      a.losses += 1;
    } else {
      a.draws += 1;
      b.draws += 1;
      a.points += 1;
      b.points += 1;
    }
  }

  for (const st of map.values()) {
    st.gameDiff = st.gameWins - st.gameLosses;
    const opps = opponents.get(st.teamId) ?? [];
    st.buchholz = opps.reduce(
      (sum, oppId) => sum + (map.get(oppId)?.points ?? 0),
      0,
    );
  }

  return [...map.values()].sort(
    (a, b) =>
      b.points - a.points ||
      b.buchholz - a.buchholz ||
      b.gameDiff - a.gameDiff ||
      a.seed - b.seed,
  );
}

export function generateNextSwissRound(params: {
  tournamentId: string;
  stageId: string;
  teams: EngineTeam[];
  existingMatches: EngineMatch[];
  bestOf: number;
  now?: string;
}): EngineMatch[] {
  const now = params.now ?? new Date().toISOString();
  const maxRound = params.existingMatches.reduce(
    (mx, m) => Math.max(mx, m.round),
    0,
  );
  const nextRound = maxRound + 1;

  const standings = computeStandings(params.teams, params.existingMatches);
  const playedPairs = new Set<string>();
  const hadBye = new Set<string>();

  for (const m of params.existingMatches) {
    if (m.status === "bye" && m.winnerTeamId) {
      hadBye.add(m.winnerTeamId);
    }
    if (m.sideATeamId && m.sideBTeamId) {
      const pairKey = [m.sideATeamId, m.sideBTeamId].sort().join(":");
      playedPairs.add(pairKey);
    }
  }

  const remaining = [...standings];
  const newMatches: EngineMatch[] = [];

  if (remaining.length % 2 === 1) {
    let byeIdx = -1;
    for (let i = remaining.length - 1; i >= 0; i--) {
      if (!hadBye.has(remaining[i].teamId)) {
        byeIdx = i;
        break;
      }
    }
    if (byeIdx === -1) byeIdx = remaining.length - 1;
    const [byeTeam] = remaining.splice(byeIdx, 1);
    const byeMatch = makeBaseMatch({
      tournamentId: params.tournamentId,
      stageId: params.stageId,
      code: `SW-R${nextRound}-BYE`,
      bracketSection: "swiss",
      round: nextRound,
      position: Math.ceil(standings.length / 2),
      bestOf: params.bestOf,
      now,
    });
    byeMatch.sideATeamId = byeTeam.teamId;
    byeMatch.isBye = true;
    byeMatch.status = "bye";
    byeMatch.winnerTeamId = byeTeam.teamId;
    newMatches.push(byeMatch);
  }

  let pos = 1;
  while (remaining.length >= 2) {
    const a = remaining.shift()!;
    let oppIdx = remaining.findIndex(
      (b) => !playedPairs.has([a.teamId, b.teamId].sort().join(":")),
    );
    if (oppIdx === -1) oppIdx = 0;
    const [b] = remaining.splice(oppIdx, 1);

    const m = makeBaseMatch({
      tournamentId: params.tournamentId,
      stageId: params.stageId,
      code: `SW-R${nextRound}-${pos}`,
      bracketSection: "swiss",
      round: nextRound,
      position: pos,
      bestOf: params.bestOf,
      now,
    });
    m.sideATeamId = a.teamId;
    m.sideBTeamId = b.teamId;
    m.status = "ready";
    newMatches.push(m);
    pos++;
  }

  return newMatches;
}

export function generateCustomSkeleton(params: {
  tournamentId: string;
  stageId: string;
  teams: EngineTeam[];
  bestOf: number;
  now?: string;
}): EngineMatch[] {
  const now = params.now ?? new Date().toISOString();
  const sorted = [...params.teams].sort((a, b) => a.seed - b.seed);
  const pairCount = Math.max(1, Math.ceil(sorted.length / 2));
  const matches: EngineMatch[] = [];

  for (let i = 0; i < pairCount; i++) {
    const m = makeBaseMatch({
      tournamentId: params.tournamentId,
      stageId: params.stageId,
      code: `C1-${i + 1}`,
      bracketSection: "custom",
      round: 1,
      position: i + 1,
      bestOf: params.bestOf,
      now,
    });
    m.sideATeamId = sorted[i * 2]?.id ?? null;
    m.sideBTeamId = sorted[i * 2 + 1]?.id ?? null;
    m.status = deriveStatusFromTeams(m.sideATeamId, m.sideBTeamId, m.status);
    matches.push(m);
  }

  if (pairCount > 1) {
    const finalNode = makeBaseMatch({
      tournamentId: params.tournamentId,
      stageId: params.stageId,
      code: "C-FINAL",
      bracketSection: "custom",
      round: 2,
      position: 1,
      bestOf: params.bestOf,
      now,
    });
    matches.push(finalNode);
  }

  return matches;
}

export function generateBracketForFormat(params: {
  formatType: FormatType;
  tournamentId: string;
  stageId: string;
  teams: EngineTeam[];
  bestOf: number;
  options?: BracketGenerationOptions;
  now?: string;
}): EngineMatch[] {
  switch (params.formatType) {
    case "single_elimination":
      return generateSingleElimination(params);
    case "double_elimination":
      return generateDoubleElimination(params);
    case "round_robin":
      return generateRoundRobin(params);
    case "swiss":
      return generateSwissRound1(params);
    case "custom":
      return generateCustomSkeleton(params);
    case "ffa_lobbies":
      throw new Error(
        "FFA Lobbies use the FFA Lobby engine rather than head-to-head match generation.",
      );
  }
}

export function wouldCreateCycle(
  matches: EngineMatch[],
  sourceMatchId: string,
  targetMatchId: string | null,
): boolean {
  if (!targetMatchId) return false;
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

function isProtectedDownstream(m: EngineMatch): boolean {
  return (
    m.status === "live" ||
    m.status === "completed" ||
    m.status === "disputed" ||
    m.sideAScore > 0 ||
    m.sideBScore > 0
  );
}

function propagateSlotChange(
  map: Map<string, EngineMatch>,
  targetMatchId: string | null,
  targetSlot: SlotSide | null,
  expectedOldTeamId: string | null,
  newTeamId: string | null,
  forceCascade: boolean,
  now: string,
  conflicts: CascadeConflict[],
  changedMatchIds: Set<string>,
): void {
  if (!targetMatchId || !targetSlot) return;
  const target = map.get(targetMatchId);
  if (!target) return;

  const currentSlotTeamId =
    targetSlot === "A" ? target.sideATeamId : target.sideBTeamId;
  if (currentSlotTeamId === newTeamId && !target.isBye) return;

  if (
    expectedOldTeamId &&
    currentSlotTeamId &&
    currentSlotTeamId !== expectedOldTeamId
  ) {
    if (!forceCascade) {
      conflicts.push({
        matchId: target.id,
        matchCode: target.code,
        status: target.status,
        reason: `Slot ${targetSlot} of ${target.code} holds a different manually assigned team.`,
      });
      return;
    }
  }

  if (isProtectedDownstream(target) && !forceCascade) {
    conflicts.push({
      matchId: target.id,
      matchCode: target.code,
      status: target.status,
      reason: `Match ${target.code} is already ${target.status} (${target.sideAScore}-${target.sideBScore}). Updating upstream will reset ${target.code}.`,
    });
    return;
  }

  const prevWinner = target.winnerTeamId;
  const prevLoser = target.loserTeamId;

  if (targetSlot === "A") target.sideATeamId = newTeamId;
  else target.sideBTeamId = newTeamId;

  if (
    target.status === "completed" ||
    target.status === "live" ||
    target.status === "disputed" ||
    target.sideAScore > 0 ||
    target.sideBScore > 0
  ) {
    target.sideAScore = 0;
    target.sideBScore = 0;
    target.winnerTeamId = null;
    target.loserTeamId = null;
    target.status = "pending";
  }

  if (target.isBye) {
    // Pass-through bye in Losers Bracket
    target.winnerTeamId = newTeamId;
    target.loserTeamId = null;
    target.status = "bye";
  } else {
    target.status = deriveStatusFromTeams(
      target.sideATeamId,
      target.sideBTeamId,
      target.status,
    );
  }
  target.updatedAt = now;
  changedMatchIds.add(target.id);

  const nextWinnerToPass = target.isBye ? newTeamId : null;

  if (prevWinner !== nextWinnerToPass) {
    propagateSlotChange(
      map,
      target.winnerNextMatchId,
      target.winnerNextSlot,
      prevWinner,
      nextWinnerToPass,
      forceCascade,
      now,
      conflicts,
      changedMatchIds,
    );
  }
  if (prevLoser) {
    propagateSlotChange(
      map,
      target.loserNextMatchId,
      target.loserNextSlot,
      prevLoser,
      null,
      forceCascade,
      now,
      conflicts,
      changedMatchIds,
    );
  }
}

function handleGrandFinalResetLink(
  map: Map<string, EngineMatch>,
  gfMatch: EngineMatch,
  forceCascade: boolean,
  now: string,
  conflicts: CascadeConflict[],
  changedMatchIds: Set<string>,
) {
  const gfReset = gfMatch.winnerNextMatchId
    ? map.get(gfMatch.winnerNextMatchId)
    : undefined;
  if (!gfReset || !isConditionalResetMatch(gfReset)) return false;

  if (isProtectedDownstream(gfReset) && !forceCascade) {
    conflicts.push({
      matchId: gfReset.id,
      matchCode: gfReset.code,
      status: gfReset.status,
      reason: `Grand Finals Reset (${gfReset.code}) is already ${gfReset.status}. Updating GF will reset ${gfReset.code}.`,
    });
    return true;
  }

  if (gfMatch.status !== "completed" || !gfMatch.winnerTeamId) {
    gfReset.sideATeamId = null;
    gfReset.sideBTeamId = null;
    gfReset.sideAScore = 0;
    gfReset.sideBScore = 0;
    gfReset.winnerTeamId = null;
    gfReset.loserTeamId = null;
    gfReset.isBye = false;
    gfReset.status = "pending";
    gfReset.updatedAt = now;
    changedMatchIds.add(gfReset.id);
    return true;
  }

  if (gfMatch.winnerTeamId === gfMatch.sideATeamId) {
    // Winners Bracket champion won GF1 -> no reset needed
    gfReset.sideATeamId = gfMatch.sideATeamId;
    gfReset.sideBTeamId = null;
    gfReset.sideAScore = 0;
    gfReset.sideBScore = 0;
    gfReset.winnerTeamId = gfMatch.sideATeamId;
    gfReset.loserTeamId = null;
    gfReset.isBye = true;
    gfReset.status = "bye";
    gfReset.updatedAt = now;
    changedMatchIds.add(gfReset.id);
    return true;
  }

  // Losers Bracket champion won GF1 -> bracket reset activates!
  gfReset.sideATeamId = gfMatch.sideATeamId;
  gfReset.sideBTeamId = gfMatch.sideBTeamId;
  gfReset.sideAScore = 0;
  gfReset.sideBScore = 0;
  gfReset.winnerTeamId = null;
  gfReset.loserTeamId = null;
  gfReset.isBye = false;
  gfReset.status = deriveStatusFromTeams(
    gfReset.sideATeamId,
    gfReset.sideBTeamId,
    "pending",
  );
  gfReset.updatedAt = now;
  changedMatchIds.add(gfReset.id);
  return true;
}

export function applyMatchUpdate(params: {
  matches: EngineMatch[];
  matchId: string;
  sideAScore: number;
  sideBScore: number;
  status?: MatchStatus;
  overrideWinnerSide?: SlotSide | null;
  forceCascade?: boolean;
  now?: string;
}): EngineMutationResult {
  const now = params.now ?? new Date().toISOString();
  const forceCascade = Boolean(params.forceCascade);
  const map = new Map(params.matches.map((m) => [m.id, { ...m }]));
  const match = map.get(params.matchId);
  if (!match) {
    throw new Error("Match not found.");
  }

  const prevWinner = match.winnerTeamId;
  const prevLoser = match.loserTeamId;
  const winsNeeded = Math.ceil(match.bestOf / 2);

  match.sideAScore = Math.max(0, params.sideAScore);
  match.sideBScore = Math.max(0, params.sideBScore);

  let nextStatus = params.status;
  let nextWinnerId: string | null = null;
  let nextLoserId: string | null = null;

  if (params.overrideWinnerSide === "A" && match.sideATeamId) {
    nextStatus = "completed";
    nextWinnerId = match.sideATeamId;
    nextLoserId = match.sideBTeamId;
  } else if (params.overrideWinnerSide === "B" && match.sideBTeamId) {
    nextStatus = "completed";
    nextWinnerId = match.sideBTeamId;
    nextLoserId = match.sideATeamId;
  } else if (
    nextStatus === "pending" ||
    nextStatus === "ready" ||
    nextStatus === "live" ||
    nextStatus === "disputed"
  ) {
    if (
      nextStatus === "live" &&
      (match.sideAScore >= winsNeeded || match.sideBScore >= winsNeeded) &&
      params.status === undefined
    ) {
      nextStatus = "completed";
    }
  } else if (
    match.sideATeamId &&
    match.sideBTeamId &&
    (match.sideAScore >= winsNeeded || match.sideBScore >= winsNeeded)
  ) {
    nextStatus = "completed";
  }

  if (nextStatus === "completed" && !nextWinnerId) {
    if (match.sideAScore > match.sideBScore && match.sideATeamId) {
      nextWinnerId = match.sideATeamId;
      nextLoserId = match.sideBTeamId;
    } else if (match.sideBScore > match.sideAScore && match.sideBTeamId) {
      nextWinnerId = match.sideBTeamId;
      nextLoserId = match.sideATeamId;
    } else {
      nextStatus = "disputed";
    }
  }

  if (!nextStatus) {
    nextStatus =
      match.sideAScore > 0 || match.sideBScore > 0
        ? "live"
        : deriveStatusFromTeams(match.sideATeamId, match.sideBTeamId, "pending");
  }

  match.status = nextStatus;
  match.winnerTeamId = nextStatus === "completed" ? nextWinnerId : null;
  match.loserTeamId = nextStatus === "completed" ? nextLoserId : null;
  match.updatedAt = now;

  const conflicts: CascadeConflict[] = [];
  const changedMatchIds = new Set<string>([match.id]);

  const handledGfReset =
    match.code === "GF" &&
    handleGrandFinalResetLink(
      map,
      match,
      forceCascade,
      now,
      conflicts,
      changedMatchIds,
    );

  if (!handledGfReset) {
    if (prevWinner !== match.winnerTeamId) {
      propagateSlotChange(
        map,
        match.winnerNextMatchId,
        match.winnerNextSlot,
        prevWinner,
        match.winnerTeamId,
        forceCascade,
        now,
        conflicts,
        changedMatchIds,
      );
    }

    if (prevLoser !== match.loserTeamId) {
      propagateSlotChange(
        map,
        match.loserNextMatchId,
        match.loserNextSlot,
        prevLoser,
        match.loserTeamId,
        forceCascade,
        now,
        conflicts,
        changedMatchIds,
      );
    }
  }

  if (conflicts.length > 0 && !forceCascade) {
    return {
      ok: false,
      matches: params.matches,
      conflicts,
      changedMatchIds: [],
    };
  }

  const resolved = resolveByesAndAdvance([...map.values()], changedMatchIds);

  return {
    ok: true,
    matches: resolved,
    conflicts: [],
    changedMatchIds: [...changedMatchIds],
  };
}

export function rerouteMatchTarget(params: {
  matches: EngineMatch[];
  matchId: string;
  branch: "winner" | "loser";
  nextMatchId: string | null;
  nextSlot: SlotSide | null;
  forceCascade?: boolean;
  now?: string;
}): EngineMutationResult {
  const now = params.now ?? new Date().toISOString();
  const forceCascade = Boolean(params.forceCascade);

  if (params.nextMatchId && !params.nextSlot) {
    throw new Error(
      "Destination slot (A or B) is required when selecting a next match.",
    );
  }

  if (wouldCreateCycle(params.matches, params.matchId, params.nextMatchId)) {
    throw new Error(
      "Invalid route: this connection would create a cycle in the bracket.",
    );
  }

  const map = new Map(params.matches.map((m) => [m.id, { ...m }]));
  const match = map.get(params.matchId);
  if (!match) throw new Error("Match not found.");

  const oldTargetId =
    params.branch === "winner"
      ? match.winnerNextMatchId
      : match.loserNextMatchId;
  const oldTargetSlot =
    params.branch === "winner" ? match.winnerNextSlot : match.loserNextSlot;
  const teamToMove =
    params.branch === "winner" ? match.winnerTeamId : match.loserTeamId;

  const conflicts: CascadeConflict[] = [];
  const changedMatchIds = new Set<string>([match.id]);

  if (teamToMove && oldTargetId && oldTargetSlot) {
    propagateSlotChange(
      map,
      oldTargetId,
      oldTargetSlot,
      teamToMove,
      null,
      forceCascade,
      now,
      conflicts,
      changedMatchIds,
    );
  }

  if (params.branch === "winner") {
    match.winnerNextMatchId = params.nextMatchId;
    match.winnerNextSlot = params.nextMatchId ? params.nextSlot : null;
  } else {
    match.loserNextMatchId = params.nextMatchId;
    match.loserNextSlot = params.nextMatchId ? params.nextSlot : null;
  }
  match.updatedAt = now;

  if (teamToMove && params.nextMatchId && params.nextSlot) {
    propagateSlotChange(
      map,
      params.nextMatchId,
      params.nextSlot,
      null,
      teamToMove,
      forceCascade,
      now,
      conflicts,
      changedMatchIds,
    );
  }

  if (conflicts.length > 0 && !forceCascade) {
    return {
      ok: false,
      matches: params.matches,
      conflicts,
      changedMatchIds: [],
    };
  }

  const resolved = resolveByesAndAdvance([...map.values()], changedMatchIds);

  return {
    ok: true,
    matches: resolved,
    conflicts: [],
    changedMatchIds: [...changedMatchIds],
  };
}

export function assignOrSwapMatchSlot(params: {
  matches: EngineMatch[];
  matchId: string;
  slot: SlotSide;
  teamId: string | null;
  now?: string;
}): EngineMatch[] {
  const now = params.now ?? new Date().toISOString();
  const map = new Map(params.matches.map((m) => [m.id, { ...m }]));
  const match = map.get(params.matchId);
  if (!match) throw new Error("Match not found.");

  if (isProtectedDownstream(match)) {
    throw new Error(
      `Cannot reassign slots on ${match.code} while status is ${match.status}. Reset the match first.`,
    );
  }

  if (params.slot === "A") match.sideATeamId = params.teamId;
  else match.sideBTeamId = params.teamId;

  match.isBye = false;
  match.winnerTeamId = null;
  match.loserTeamId = null;
  match.status = deriveStatusFromTeams(
    match.sideATeamId,
    match.sideBTeamId,
    "pending",
  );
  match.updatedAt = now;
  return resolveByesAndAdvance([...map.values()]);
}

export function swapSlotsAcrossMatches(params: {
  matches: EngineMatch[];
  matchAId: string;
  slotA: SlotSide;
  matchBId: string;
  slotB: SlotSide;
  now?: string;
}): { matches: EngineMatch[]; changedMatchIds: string[] } {
  const now = params.now ?? new Date().toISOString();
  const map = new Map(params.matches.map((m) => [m.id, { ...m }]));
  const mA = map.get(params.matchAId);
  const mB = map.get(params.matchBId);
  if (!mA || !mB) {
    throw new Error("Match not found for slot swap.");
  }

  if (isProtectedDownstream(mA)) {
    throw new Error(
      `Cannot swap slots on ${mA.code} while status is ${mA.status}. Reset it first.`,
    );
  }
  if (isProtectedDownstream(mB)) {
    throw new Error(
      `Cannot swap slots on ${mB.code} while status is ${mB.status}. Reset it first.`,
    );
  }

  const teamA = params.slotA === "A" ? mA.sideATeamId : mA.sideBTeamId;
  const teamB = params.slotB === "A" ? mB.sideATeamId : mB.sideBTeamId;

  if (params.slotA === "A") mA.sideATeamId = teamB;
  else mA.sideBTeamId = teamB;

  if (params.slotB === "A") mB.sideATeamId = teamA;
  else mB.sideBTeamId = teamA;

  for (const m of [mA, mB]) {
    m.isBye = false;
    m.winnerTeamId = null;
    m.loserTeamId = null;
    m.status = deriveStatusFromTeams(m.sideATeamId, m.sideBTeamId, "pending");
    m.updatedAt = now;
  }

  const changedMatchIds = new Set<string>([mA.id, mB.id]);
  const resolved = resolveByesAndAdvance([...map.values()], changedMatchIds);
  return { matches: resolved, changedMatchIds: [...changedMatchIds] };
}

export function swapMatchSides(params: {
  matches: EngineMatch[];
  matchId: string;
  now?: string;
}): EngineMatch[] {
  const now = params.now ?? new Date().toISOString();
  const map = new Map(params.matches.map((m) => [m.id, { ...m }]));
  const match = map.get(params.matchId);
  if (!match) throw new Error("Match not found.");

  const tmpTeam = match.sideATeamId;
  match.sideATeamId = match.sideBTeamId;
  match.sideBTeamId = tmpTeam;

  const tmpScore = match.sideAScore;
  match.sideAScore = match.sideBScore;
  match.sideBScore = tmpScore;

  match.updatedAt = now;
  return [...map.values()];
}

export function deleteMatchNode(params: {
  matches: EngineMatch[];
  matchId: string;
  forceCascade?: boolean;
  now?: string;
}): { matches: EngineMatch[]; changedMatchIds: string[]; deletedId: string } {
  const now = params.now ?? new Date().toISOString();
  const target = params.matches.find((m) => m.id === params.matchId);
  if (!target) throw new Error("Match not found.");

  if (isProtectedDownstream(target) && !params.forceCascade) {
    throw new Error(
      `Match ${target.code} is ${target.status}. Reset it before deleting.`,
    );
  }

  const changedMatchIds = new Set<string>();
  const remaining: EngineMatch[] = [];

  for (const m of params.matches) {
    if (m.id === params.matchId) continue;
    const copy = { ...m };
    let modified = false;
    if (copy.winnerNextMatchId === params.matchId) {
      copy.winnerNextMatchId = null;
      copy.winnerNextSlot = null;
      modified = true;
    }
    if (copy.loserNextMatchId === params.matchId) {
      copy.loserNextMatchId = null;
      copy.loserNextSlot = null;
      modified = true;
    }
    if (modified) {
      copy.updatedAt = now;
      changedMatchIds.add(copy.id);
    }
    remaining.push(copy);
  }

  return {
    matches: resolveByesAndAdvance(remaining, changedMatchIds),
    changedMatchIds: [...changedMatchIds],
    deletedId: params.matchId,
  };
}
