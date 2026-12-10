import type { EngineTeam } from "./bracket-engine";

export const DEFAULT_PLACEMENT_POINTS: Record<number, number> = {
  1: 12,
  2: 9,
  3: 7,
  4: 5,
  5: 4,
  6: 3,
  7: 3,
  8: 2,
  9: 2,
  10: 1,
  11: 1,
  12: 1,
};

export interface FfaGameScoreInput {
  teamId: string;
  gameNumber: number;
  placement: number;
  kills: number;
}

export interface FfaStandingRow {
  teamId: string;
  seed: number;
  name: string;
  tag: string;
  slotNumber: number;
  placementPoints: number;
  killPoints: number;
  totalKills: number;
  totalPoints: number;
  bestGamePoints: number;
  bestPlacement: number | null;
  games: Array<{
    gameNumber: number;
    placement: number;
    kills: number;
    placementPts: number;
    killPts: number;
    totalPts: number;
  }>;
}

/**
 * Distributes seeded teams evenly across lobbies using snake seeding (1,2,3, 3,2,1, ...).
 */
export function snakeDistributeTeams(
  teams: EngineTeam[],
  teamsPerLobby: number,
): EngineTeam[][] {
  const sorted = [...teams].sort((a, b) => a.seed - b.seed);
  if (sorted.length === 0) return [];
  const lobbySize = Math.max(2, teamsPerLobby);
  const lobbyCount = Math.max(1, Math.ceil(sorted.length / lobbySize));
  const buckets: EngineTeam[][] = Array.from({ length: lobbyCount }, () => []);

  for (let i = 0; i < sorted.length; i++) {
    const cycle = Math.floor(i / lobbyCount);
    const offset = i % lobbyCount;
    const lobbyIdx = cycle % 2 === 0 ? offset : lobbyCount - 1 - offset;
    buckets[lobbyIdx].push(sorted[i]);
  }

  return buckets.filter((b) => b.length > 0);
}

export function parsePlacementPoints(jsonText: string): Record<number, number> {
  try {
    const parsed = JSON.parse(jsonText) as Record<string, unknown>;
    const out: Record<number, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const rank = Number(k);
      const pts = Number(v);
      if (Number.isInteger(rank) && rank > 0 && Number.isFinite(pts)) {
        out[rank] = pts;
      }
    }
    return Object.keys(out).length > 0 ? out : { ...DEFAULT_PLACEMENT_POINTS };
  } catch {
    return { ...DEFAULT_PLACEMENT_POINTS };
  }
}

export function computeFfaLobbyStandings(params: {
  teams: Array<{
    team: EngineTeam;
    slotNumber: number;
  }>;
  scores: FfaGameScoreInput[];
  gamesCount: number;
  pointsPerKill: number;
  placementPoints: Record<number, number>;
}): FfaStandingRow[] {
  const scoreMap = new Map<string, FfaGameScoreInput>();
  for (const s of params.scores) {
    scoreMap.set(`${s.teamId}:${s.gameNumber}`, s);
  }

  const rows: FfaStandingRow[] = params.teams.map(({ team, slotNumber }) => {
    let placementPoints = 0;
    let killPoints = 0;
    let totalKills = 0;
    let bestGamePoints = 0;
    let bestPlacement: number | null = null;

    const games: FfaStandingRow["games"] = [];

    for (let g = 1; g <= params.gamesCount; g++) {
      const rec = scoreMap.get(`${team.id}:${g}`);
      const placement = rec?.placement ?? 0;
      const kills = rec?.kills ?? 0;
      const pPts = placement > 0 ? (params.placementPoints[placement] ?? 0) : 0;
      const kPts = Math.max(0, kills) * params.pointsPerKill;
      const gTotal = pPts + kPts;

      placementPoints += pPts;
      killPoints += kPts;
      totalKills += Math.max(0, kills);
      if (gTotal > bestGamePoints) bestGamePoints = gTotal;
      if (placement > 0 && (bestPlacement === null || placement < bestPlacement)) {
        bestPlacement = placement;
      }

      games.push({
        gameNumber: g,
        placement,
        kills,
        placementPts: pPts,
        killPts: kPts,
        totalPts: gTotal,
      });
    }

    return {
      teamId: team.id,
      seed: team.seed,
      name: team.name,
      tag: team.tag,
      slotNumber,
      placementPoints,
      killPoints,
      totalKills,
      totalPoints: placementPoints + killPoints,
      bestGamePoints,
      bestPlacement,
      games,
    };
  });

  return rows.sort(
    (a, b) =>
      b.totalPoints - a.totalPoints ||
      b.placementPoints - a.placementPoints ||
      b.totalKills - a.totalKills ||
      b.bestGamePoints - a.bestGamePoints ||
      a.seed - b.seed,
  );
}
