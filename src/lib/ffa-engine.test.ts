import { describe, expect, it } from "vitest";
import type { EngineTeam } from "./bracket-engine";
import {
  computeFfaLobbyStandings,
  DEFAULT_PLACEMENT_POINTS,
  snakeDistributeTeams,
} from "./ffa-engine";

function makeTeams(count: number): EngineTeam[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `t-${idx + 1}`,
    seed: idx + 1,
    name: `Squad ${idx + 1}`,
    tag: `S${idx + 1}`,
    checkedIn: true,
  }));
}

describe("FFA Engine", () => {
  it("snake-distributes seeded teams across lobbies evenly", () => {
    const teams = makeTeams(8);
    const lobbies = snakeDistributeTeams(teams, 4);
    expect(lobbies).toHaveLength(2);
    expect(lobbies[0].map((t) => t.seed)).toEqual([1, 4, 5, 8]);
    expect(lobbies[1].map((t) => t.seed)).toEqual([2, 3, 6, 7]);
  });

  it("computes placement + kill points and breaks ties properly", () => {
    const teams = makeTeams(3);
    const standings = computeFfaLobbyStandings({
      teams: teams.map((team, idx) => ({ team, slotNumber: idx + 1 })),
      gamesCount: 2,
      pointsPerKill: 1,
      placementPoints: DEFAULT_PLACEMENT_POINTS,
      scores: [
        // Team 1: G1 2nd (9) + 3 kills = 12; G2 5th (4) + 2 kills = 6 -> Total 18
        { teamId: "t-1", gameNumber: 1, placement: 2, kills: 3 },
        { teamId: "t-1", gameNumber: 2, placement: 5, kills: 2 },
        // Team 2: G1 1st (12) + 8 kills = 20; G2 4th (5) + 1 kill = 6 -> Total 26
        { teamId: "t-2", gameNumber: 1, placement: 1, kills: 8 },
        { teamId: "t-2", gameNumber: 2, placement: 4, kills: 1 },
        // Team 3: G1 3rd (7) + 1 kill = 8; G2 1st (12) + 4 kills = 16 -> Total 24
        { teamId: "t-3", gameNumber: 1, placement: 3, kills: 1 },
        { teamId: "t-3", gameNumber: 2, placement: 1, kills: 4 },
      ],
    });

    expect(standings.map((r) => r.teamId)).toEqual(["t-2", "t-3", "t-1"]);
    expect(standings[0].totalPoints).toBe(26);
    expect(standings[0].placementPoints).toBe(17);
    expect(standings[0].killPoints).toBe(9);
    expect(standings[1].totalPoints).toBe(24);
    expect(standings[2].totalPoints).toBe(18);
  });
});
