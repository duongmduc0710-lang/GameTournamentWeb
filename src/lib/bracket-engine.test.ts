import { describe, expect, it } from "vitest";
import {
  applyMatchUpdate,
  assignOrSwapMatchSlot,
  computeSeedOrder,
  computeStandings,
  deleteMatchNode,
  generateDoubleElimination,
  generateNextSwissRound,
  generateRoundRobin,
  generateSingleElimination,
  generateSwissRound1,
  rerouteMatchTarget,
  swapSlotsAcrossMatches,
  wouldCreateCycle,
  type EngineTeam,
} from "./bracket-engine";

function makeTeams(count: number): EngineTeam[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `team-${idx + 1}`,
    seed: idx + 1,
    name: `Team ${idx + 1}`,
    tag: `T${idx + 1}`,
    checkedIn: true,
  }));
}

describe("computeSeedOrder", () => {
  it("orders 8 seeds symmetrically so top seeds meet in later rounds", () => {
    expect(computeSeedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
  });
});

describe("Single Elimination", () => {
  it("creates 7 matches for 8 teams and advances winners to finals", () => {
    const teams = makeTeams(8);
    const matches = generateSingleElimination({
      tournamentId: "t1",
      stageId: "s1",
      teams,
      bestOf: 3,
    });
    expect(matches).toHaveLength(7);

    const r1 = matches.filter((m) => m.round === 1);
    expect(r1).toHaveLength(4);
    expect(r1.every((m) => m.status === "ready")).toBe(true);

    // Complete first R1 match (2-0)
    const res1 = applyMatchUpdate({
      matches,
      matchId: r1[0].id,
      sideAScore: 2,
      sideBScore: 0,
    });
    expect(res1.ok).toBe(true);
    const nextMatch = res1.matches.find((m) => m.id === r1[0].winnerNextMatchId)!;
    expect(nextMatch.sideATeamId).toBe(r1[0].sideATeamId);
    expect(nextMatch.status).toBe("pending");
  });

  it("handles 6 teams with 2 Round-1 Byes advancing top seeds automatically", () => {
    const teams = makeTeams(6);
    const matches = generateSingleElimination({
      tournamentId: "t1",
      stageId: "s1",
      teams,
      bestOf: 3,
    });
    const byes = matches.filter((m) => m.isBye);
    expect(byes).toHaveLength(2);

    const semis = matches.filter((m) => m.round === 2);
    // Seeds 1 and 2 had byes and should already occupy their SF slots
    const semiAssigned = semis.flatMap((m) =>
      [m.sideATeamId, m.sideBTeamId].filter(Boolean),
    );
    expect(semiAssigned).toContain("team-1");
    expect(semiAssigned).toContain("team-2");
  });
});

describe("Double Elimination", () => {
  it("wires Winners, Losers, and Grand Final properly for 8 teams", () => {
    const teams = makeTeams(8);
    const matches = generateDoubleElimination({
      tournamentId: "t1",
      stageId: "s1",
      teams,
      bestOf: 3,
    });

    const winners = matches.filter((m) => m.bracketSection === "winners");
    const losers = matches.filter((m) => m.bracketSection === "losers");
    const gf = matches.filter((m) => m.bracketSection === "grand_final");

    expect(winners).toHaveLength(7); // 4 + 2 + 1
    expect(losers).toHaveLength(6); // 2 + 2 + 1 + 1
    expect(gf).toHaveLength(2); // GF + conditional GF-R
    expect(gf.map((m) => m.code)).toEqual(["GF", "GF-R"]);

    // Complete W1-1 and verify winner -> W2-1 Slot A and loser -> L1-1 Slot A
    const w1 = winners.find((m) => m.code === "W1-1")!;
    const res = applyMatchUpdate({
      matches,
      matchId: w1.id,
      sideAScore: 2,
      sideBScore: 1,
    });
    expect(res.ok).toBe(true);

    const w2 = res.matches.find((m) => m.id === w1.winnerNextMatchId)!;
    const l1 = res.matches.find((m) => m.id === w1.loserNextMatchId)!;
    expect(w2.sideATeamId).toBe(w1.sideATeamId);
    expect(l1.sideATeamId).toBe(w1.sideBTeamId);
  });
});

describe("Cascade Rollback & Conflict Guard", () => {
  it("auto-updates unstarted downstream match when admin reverses a score", () => {
    const teams = makeTeams(4);
    let matches = generateSingleElimination({
      tournamentId: "t1",
      stageId: "s1",
      teams,
      bestOf: 3,
    });

    const r1 = matches.filter((m) => m.round === 1);
    const r1m1 = r1[0];
    const teamA = r1m1.sideATeamId!;
    const teamB = r1m1.sideBTeamId!;

    // Team A wins 2-0
    let res = applyMatchUpdate({
      matches,
      matchId: r1m1.id,
      sideAScore: 2,
      sideBScore: 0,
    });
    expect(res.ok).toBe(true);
    matches = res.matches;

    const finalBefore = matches.find((m) => m.code === "GF")!;
    expect(finalBefore.sideATeamId).toBe(teamA);

    // Admin reverses score: Team B wins 2-1
    res = applyMatchUpdate({
      matches,
      matchId: r1m1.id,
      sideAScore: 1,
      sideBScore: 2,
    });
    expect(res.ok).toBe(true);
    const finalAfter = res.matches.find((m) => m.code === "GF")!;
    expect(finalAfter.sideATeamId).toBe(teamB);
  });

  it("blocks cascade and reports conflict when downstream match is already live or completed, unless forced", () => {
    const teams = makeTeams(4);
    let matches = generateSingleElimination({
      tournamentId: "t1",
      stageId: "s1",
      teams,
      bestOf: 3,
    });

    const r1 = matches.filter((m) => m.round === 1);
    matches = applyMatchUpdate({
      matches,
      matchId: r1[0].id,
      sideAScore: 2,
      sideBScore: 0,
    }).matches;
    matches = applyMatchUpdate({
      matches,
      matchId: r1[1].id,
      sideAScore: 2,
      sideBScore: 0,
    }).matches;

    const gf = matches.find((m) => m.code === "GF")!;
    expect(gf.status).toBe("ready");

    // Start GF live (1-0)
    matches = applyMatchUpdate({
      matches,
      matchId: gf.id,
      sideAScore: 1,
      sideBScore: 0,
      status: "live",
    }).matches;

    // Attempt to reverse R1-1 without forceCascade
    const blocked = applyMatchUpdate({
      matches,
      matchId: r1[0].id,
      sideAScore: 0,
      sideBScore: 2,
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.conflicts).toHaveLength(1);
    expect(blocked.conflicts[0].matchCode).toBe("GF");

    // Now forceCascade
    const forced = applyMatchUpdate({
      matches,
      matchId: r1[0].id,
      sideAScore: 0,
      sideBScore: 2,
      forceCascade: true,
    });
    expect(forced.ok).toBe(true);
    const resetGf = forced.matches.find((m) => m.code === "GF")!;
    expect(resetGf.sideATeamId).toBe(r1[0].sideBTeamId);
    expect(resetGf.sideAScore).toBe(0);
    expect(resetGf.sideBScore).toBe(0);
    expect(resetGf.status).toBe("ready");
  });
});

describe("Custom DAG Routing & Cycle Prevention", () => {
  it("prevents cycles and moves completed winner when rerouted", () => {
    const teams = makeTeams(4);
    let matches = generateSingleElimination({
      tournamentId: "t1",
      stageId: "s1",
      teams,
      bestOf: 1,
    });
    const r1m1 = matches.find((m) => m.round === 1 && m.position === 1)!;
    const r1m2 = matches.find((m) => m.round === 1 && m.position === 2)!;
    const gf = matches.find((m) => m.code === "GF")!;

    // Cycle check: GF cannot route back to r1m1
    expect(wouldCreateCycle(matches, gf.id, r1m1.id)).toBe(true);
    expect(wouldCreateCycle(matches, r1m1.id, gf.id)).toBe(false);

    // Complete r1m1 (winner goes to GF Slot A)
    matches = applyMatchUpdate({
      matches,
      matchId: r1m1.id,
      sideAScore: 1,
      sideBScore: 0,
    }).matches;
    expect(matches.find((m) => m.id === gf.id)!.sideATeamId).toBe(r1m1.sideATeamId);

    // Reroute r1m1 winner to GF Slot B instead (and clear r1m2 first)
    matches = rerouteMatchTarget({
      matches,
      matchId: r1m2.id,
      branch: "winner",
      nextMatchId: null,
      nextSlot: null,
    }).matches;

    const rerouted = rerouteMatchTarget({
      matches,
      matchId: r1m1.id,
      branch: "winner",
      nextMatchId: gf.id,
      nextSlot: "B",
    });
    expect(rerouted.ok).toBe(true);
    const updatedGf = rerouted.matches.find((m) => m.id === gf.id)!;
    expect(updatedGf.sideATeamId).toBeNull();
    expect(updatedGf.sideBTeamId).toBe(r1m1.sideATeamId);
  });

  it("allows direct slot assignment on pending matches", () => {
    const teams = makeTeams(4);
    const matches = generateSingleElimination({
      tournamentId: "t1",
      stageId: "s1",
      teams,
      bestOf: 1,
    });
    const gf = matches.find((m) => m.code === "GF")!;
    const updated = assignOrSwapMatchSlot({
      matches,
      matchId: gf.id,
      slot: "A",
      teamId: "team-3",
    });
    expect(updated.find((m) => m.id === gf.id)!.sideATeamId).toBe("team-3");
  });
});

describe("Round Robin & Swiss", () => {
  it("generates N*(N-1)/2 matches for Round Robin and computes standings", () => {
    const teams = makeTeams(4);
    let matches = generateRoundRobin({
      tournamentId: "t1",
      stageId: "s1",
      teams,
      bestOf: 1,
    });
    expect(matches).toHaveLength(6);

    matches = applyMatchUpdate({
      matches,
      matchId: matches[0].id,
      sideAScore: 1,
      sideBScore: 0,
    }).matches;

    const standings = computeStandings(teams, matches);
    expect(standings[0].teamId).toBe(matches[0].sideATeamId);
    expect(standings[0].points).toBe(3);
  });

  it("generates Swiss Round 1 and pairs Round 2 without rematches", () => {
    const teams = makeTeams(4);
    let matches = generateSwissRound1({
      tournamentId: "t1",
      stageId: "s1",
      teams,
      bestOf: 1,
    });
    expect(matches).toHaveLength(2);

    for (const m of matches) {
      matches = applyMatchUpdate({
        matches,
        matchId: m.id,
        sideAScore: 1,
        sideBScore: 0,
      }).matches;
    }

    const r2 = generateNextSwissRound({
      tournamentId: "t1",
      stageId: "s1",
      teams,
      existingMatches: matches,
      bestOf: 1,
    });
    expect(r2).toHaveLength(2);

    // Winners play each other in Round 2
    const r1Winners = new Set(matches.map((m) => m.winnerTeamId));
    expect(r1Winners.has(r2[0].sideATeamId)).toBe(true);
    expect(r1Winners.has(r2[0].sideBTeamId)).toBe(true);
  });

  it("generates double round robin fixtures when doubleRoundRobin is enabled", () => {
    const teams = makeTeams(4);
    const matches = generateRoundRobin({
      tournamentId: "t1",
      stageId: "s1",
      teams,
      bestOf: 1,
      options: { doubleRoundRobin: true },
    });
    expect(matches).toHaveLength(12);
  });
});

describe("Main Bracket Customization & Edge Cases", () => {
  it("supports optional 3rd-place decider and finalsBestOf in Single Elimination", () => {
    const teams = makeTeams(4);
    let matches = generateSingleElimination({
      tournamentId: "t1",
      stageId: "s1",
      teams,
      bestOf: 3,
      options: { includeThirdPlace: true, finalsBestOf: 5 },
    });

    const thirdPlace = matches.find((m) => m.code === "3RD")!;
    const gf = matches.find((m) => m.code === "GF")!;
    expect(thirdPlace).toBeTruthy();
    expect(gf.bestOf).toBe(5);

    const sf = matches.filter((m) => m.round === 1);
    for (const m of sf) {
      matches = applyMatchUpdate({
        matches,
        matchId: m.id,
        sideAScore: 2,
        sideBScore: 0,
      }).matches;
    }

    const updatedThird = matches.find((m) => m.id === thirdPlace.id)!;
    expect(updatedThird.status).toBe("ready");
    expect(updatedThird.sideATeamId).toBe(sf[0].sideBTeamId);
    expect(updatedThird.sideBTeamId).toBe(sf[1].sideBTeamId);
  });

  it("propagates dead-feeder byes into Losers Bracket for 5-team Double Elimination", () => {
    const teams = makeTeams(5);
    let matches = generateDoubleElimination({
      tournamentId: "t1",
      stageId: "s1",
      teams,
      bestOf: 3,
      options: { grandFinalsReset: true },
    });

    // Play all ready WB-R1 matches (the single non-bye match among 5 teams)
    const readyWb1 = matches.filter(
      (m) => m.bracketSection === "winners" && m.round === 1 && m.status === "ready",
    );
    expect(readyWb1).toHaveLength(1);
    const wb1Loser = readyWb1[0].sideBTeamId!;

    matches = applyMatchUpdate({
      matches,
      matchId: readyWb1[0].id,
      sideAScore: 2,
      sideBScore: 0,
    }).matches;

    // LB should not have wb1Loser stuck waiting forever on a bye feeder
    const lbWithTeam = matches.filter(
      (m) =>
        m.bracketSection === "losers" &&
        (m.sideATeamId === wb1Loser || m.sideBTeamId === wb1Loser),
    );
    expect(lbWithTeam.length).toBeGreaterThanOrEqual(1);
    // Its LB-R1 node facing a dead WB-R1 feeder should auto-resolve as bye and advance
    const lbR1Node = matches.find(
      (m) => m.bracketSection === "losers" && m.round === 1 && m.winnerTeamId === wb1Loser,
    );
    expect(lbR1Node?.status).toBe("bye");
  });

  it("handles conditional Grand Finals Reset when WB wins vs when LB wins", () => {
    const teams = makeTeams(4);
    let matches = generateDoubleElimination({
      tournamentId: "t1",
      stageId: "s1",
      teams,
      bestOf: 1,
      options: { grandFinalsReset: true },
    });

    const wb1 = matches.filter((m) => m.bracketSection === "winners" && m.round === 1);
    for (const m of wb1) {
      matches = applyMatchUpdate({
        matches,
        matchId: m.id,
        sideAScore: 1,
        sideBScore: 0,
      }).matches;
    }

    const wbFinal = matches.find((m) => m.bracketSection === "winners" && m.round === 2)!;
    matches = applyMatchUpdate({
      matches,
      matchId: wbFinal.id,
      sideAScore: 1,
      sideBScore: 0,
    }).matches;

    const lb1 = matches.find((m) => m.bracketSection === "losers" && m.round === 1)!;
    matches = applyMatchUpdate({
      matches,
      matchId: lb1.id,
      sideAScore: 1,
      sideBScore: 0,
    }).matches;

    const lb2 = matches.find((m) => m.bracketSection === "losers" && m.round === 2)!;
    matches = applyMatchUpdate({
      matches,
      matchId: lb2.id,
      sideAScore: 1,
      sideBScore: 0,
    }).matches;

    const gfBefore = matches.find((m) => m.code === "GF")!;
    expect(gfBefore.status).toBe("ready");

    // Case 1: WB champion (Side A) wins GF -> GF-R is skipped (bye)
    const wbWins = applyMatchUpdate({
      matches,
      matchId: gfBefore.id,
      sideAScore: 1,
      sideBScore: 0,
    }).matches;
    const gfrSkipped = wbWins.find((m) => m.code === "GF-R")!;
    expect(gfrSkipped.status).toBe("bye");
    expect(gfrSkipped.isBye).toBe(true);

    // Case 2: LB champion (Side B) beats WB champion -> GF-R activates as ready
    const lbWins = applyMatchUpdate({
      matches,
      matchId: gfBefore.id,
      sideAScore: 0,
      sideBScore: 1,
    }).matches;
    const gfrActive = lbWins.find((m) => m.code === "GF-R")!;
    expect(gfrActive.status).toBe("ready");
    expect(gfrActive.isBye).toBe(false);
    expect(gfrActive.sideATeamId).toBe(gfBefore.sideATeamId);
    expect(gfrActive.sideBTeamId).toBe(gfBefore.sideBTeamId);
  });

  it("swaps slots across matches and deletes unstarted match nodes safely", () => {
    const teams = makeTeams(4);
    const matches = generateSingleElimination({
      tournamentId: "t1",
      stageId: "s1",
      teams,
      bestOf: 3,
    });
    const r1m1 = matches.find((m) => m.round === 1 && m.position === 1)!;
    const r1m2 = matches.find((m) => m.round === 1 && m.position === 2)!;

    const swapped = swapSlotsAcrossMatches({
      matches,
      matchAId: r1m1.id,
      slotA: "B",
      matchBId: r1m2.id,
      slotB: "A",
    }).matches;
    expect(swapped.find((m) => m.id === r1m1.id)!.sideBTeamId).toBe(r1m2.sideATeamId);
    expect(swapped.find((m) => m.id === r1m2.id)!.sideATeamId).toBe(r1m1.sideBTeamId);

    const gf = swapped.find((m) => m.code === "GF")!;
    const afterDelete = deleteMatchNode({
      matches: swapped,
      matchId: gf.id,
    }).matches;
    expect(afterDelete.find((m) => m.id === gf.id)).toBeUndefined();
    expect(
      afterDelete.find((m) => m.id === r1m1.id)!.winnerNextMatchId,
    ).toBeNull();
  });
});
