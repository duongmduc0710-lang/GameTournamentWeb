import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addCustomMatchAction,
  bulkUpdateRoundBestOfAction,
  createTournament,
  deleteMatchNodeAction,
  generateBracketAction,
  getTournamentSnapshot,
  mutateMatchAction,
  replaceImportedTeams,
  ServiceError,
  swapSlotsAcrossMatchesAction,
  toggleTeamCheckIn,
} from "./tournament-service";

const TEST_DB_PATH = path.resolve(
  process.cwd(),
  `tmp-integration-test-${process.pid}-${Date.now()}.db`,
);

describe("Tournament Service Integration", () => {
  beforeAll(() => {
    process.env.DATABASE_URL = `file:${TEST_DB_PATH}`;
  });

  afterAll(() => {
    for (const suffix of ["", "-wal", "-shm"]) {
      const file = `${TEST_DB_PATH}${suffix}`;
      if (fs.existsSync(file)) {
        try {
          fs.unlinkSync(file);
        } catch {
          // ignore on Windows file lock release timing
        }
      }
    }
  });

  it("runs full lifecycle: config -> import -> bracket -> live score -> cascade conflict -> reroute", async () => {
    const { snapshot, adminToken } = await createTournament({
      title: "Global Open Cup",
      gameTitle: "Valorant",
      teamCount: 4,
      playersPerTeam: 5,
      subsPerTeam: 1,
      defaultBestOf: 3,
      formatType: "single_elimination",
      timezone: "UTC",
      rulesText: "Standard Bo3 VCT rules.",
    });

    const slug = snapshot.tournament.slug;
    expect(snapshot.isAdmin).toBe(true);
    expect(snapshot.tournament.teamCount).toBe(4);

    // Unauthorized edit fails
    await expect(
      generateBracketAction({ slug, token: "wrong-token" }),
    ).rejects.toThrow(ServiceError);

    // Import 4 teams
    const afterImport = await replaceImportedTeams({
      slug,
      token: adminToken,
      sourceLabel: "test-template.xlsx",
      importedTeams: [1, 2, 3, 4].map((seed) => ({
        seed,
        name: `Team ${seed}`,
        tag: `T${seed}`,
        members: [
          { slotIndex: 1, role: "starter", gamerTag: `P${seed}A` },
          { slotIndex: 2, role: "starter", gamerTag: `P${seed}B` },
        ],
      })),
    });
    expect(afterImport.teams).toHaveLength(4);

    // Generate Single Elimination bracket
    const afterBracket = await generateBracketAction({
      slug,
      token: adminToken,
    });
    expect(afterBracket.matches).toHaveLength(3);

    const r1 = afterBracket.matches.filter((m) => m.round === 1);
    const gf = afterBracket.matches.find((m) => m.code === "GF")!;

    // Complete both R1 matches
    await mutateMatchAction({
      slug,
      token: adminToken,
      matchId: r1[0].id,
      payload: { action: "update_score", sideAScore: 2, sideBScore: 0 },
    });
    const beforeGf = await mutateMatchAction({
      slug,
      token: adminToken,
      matchId: r1[1].id,
      payload: { action: "update_score", sideAScore: 2, sideBScore: 1 },
    });

    const gfReady = beforeGf.matches.find((m) => m.id === gf.id)!;
    expect(gfReady.status).toBe("ready");

    // Start GF live
    await mutateMatchAction({
      slug,
      token: adminToken,
      matchId: gf.id,
      payload: {
        action: "update_score",
        sideAScore: 1,
        sideBScore: 0,
        status: "live",
      },
    });

    // Attempting to flip r1[0] without forceCascade throws 409 Conflict
    await expect(
      mutateMatchAction({
        slug,
        token: adminToken,
        matchId: r1[0].id,
        payload: { action: "update_score", sideAScore: 0, sideBScore: 2 },
      }),
    ).rejects.toMatchObject({ status: 409 });

    // Force cascade succeeds and resets GF
    const afterForce = await mutateMatchAction({
      slug,
      token: adminToken,
      matchId: r1[0].id,
      payload: {
        action: "update_score",
        sideAScore: 0,
        sideBScore: 2,
        forceCascade: true,
      },
    });
    const gfReset = afterForce.matches.find((m) => m.id === gf.id)!;
    expect(gfReset.sideAScore).toBe(0);
    expect(gfReset.sideATeamId).toBe(r1[0].sideBTeamId);

    // Public spectator snapshot hides admin status
    const publicView = await getTournamentSnapshot(slug, null);
    expect(publicView.isAdmin).toBe(false);
    expect(publicView.auditLogs.length).toBeGreaterThan(3);
  });

  it("supports checkedInOnly pool, bulk round Best-Of, cross-match slot swap, per-game scores, and match node deletion", async () => {
    const { snapshot, adminToken } = await createTournament({
      title: "Custom Pro Series",
      gameTitle: "CS2",
      teamCount: 4,
      playersPerTeam: 5,
      subsPerTeam: 0,
      formatType: "single_elimination",
      defaultBestOf: 1,
    });

    const slug = snapshot.tournament.slug;
    const withTeams = await replaceImportedTeams({
      slug,
      token: adminToken,
      sourceLabel: "custom-pro-series.csv",
      importedTeams: [
        { seed: 1, name: "Alpha", tag: "ALP", members: [{ slotIndex: 1, role: "starter", gamerTag: "p1" }] },
        { seed: 2, name: "Bravo", tag: "BRV", members: [{ slotIndex: 1, role: "starter", gamerTag: "q1" }] },
        { seed: 3, name: "Charlie", tag: "CHR", members: [{ slotIndex: 1, role: "starter", gamerTag: "r1" }] },
        { seed: 4, name: "Delta", tag: "DLT", members: [{ slotIndex: 1, role: "starter", gamerTag: "s1" }] },
      ],
    });

    // Imported teams default to checkedIn = true; mark 2 teams NOT checked in
    await toggleTeamCheckIn({
      slug,
      adminToken,
      teamId: withTeams.teams[2].id,
      checkedIn: false,
    });
    await toggleTeamCheckIn({
      slug,
      adminToken,
      teamId: withTeams.teams[3].id,
      checkedIn: false,
    });

    // Generate using checked-in only -> 1 finals match with 2 teams
    const checkedOnlyBracket = await generateBracketAction({
      slug,
      token: adminToken,
      checkedInOnly: true,
      bestOf: 3,
    });
    expect(checkedOnlyBracket.matches).toHaveLength(1);

    // Regenerate with all 4 teams and 3rd-place decider
    const fullBracket = await generateBracketAction({
      slug,
      token: adminToken,
      checkedInOnly: false,
      includeThirdPlace: true,
      bestOf: 1,
      finalsBestOf: 5,
    });
    expect(fullBracket.matches).toHaveLength(4);
    const gf = fullBracket.matches.find((m) => m.code === "GF")!;
    expect(gf.bestOf).toBe(5);

    // Bulk update Round 1 to Bo3
    const afterBulk = await bulkUpdateRoundBestOfAction({
      slug,
      token: adminToken,
      stageId: fullBracket.stages[0].id,
      bracketSection: "winners",
      round: 1,
      bestOf: 3,
    });
    const updatedR1 = afterBulk.matches.filter((m) => m.round === 1);
    expect(updatedR1.every((m) => m.bestOf === 3)).toBe(true);

    // Swap slots across Round 1 matches
    const origM1B = updatedR1[0].sideBTeamId;
    const origM2A = updatedR1[1].sideATeamId;
    const afterSwap = await swapSlotsAcrossMatchesAction({
      slug,
      token: adminToken,
      matchAId: updatedR1[0].id,
      slotA: "B",
      matchBId: updatedR1[1].id,
      slotB: "A",
    });
    expect(afterSwap.matches.find((m) => m.id === updatedR1[0].id)!.sideBTeamId).toBe(origM2A);
    expect(afterSwap.matches.find((m) => m.id === updatedR1[1].id)!.sideATeamId).toBe(origM1B);

    // Save score with per-game breakdown
    const withGames = await mutateMatchAction({
      slug,
      token: adminToken,
      matchId: updatedR1[0].id,
      payload: {
        action: "update_score",
        sideAScore: 2,
        sideBScore: 1,
        status: "completed",
        games: [
          { gameNumber: 1, mapOrMode: "Mirage", sideAPoints: 13, sideBPoints: 9, winnerSide: "A", notes: "" },
          { gameNumber: 2, mapOrMode: "Inferno", sideAPoints: 8, sideBPoints: 13, winnerSide: "B", notes: "" },
          { gameNumber: 3, mapOrMode: "Anubis", sideAPoints: 13, sideBPoints: 11, winnerSide: "A", notes: "" },
        ],
      },
    });
    const scoredMatch = withGames.matches.find((m) => m.id === updatedR1[0].id)!;
    expect(scoredMatch.games).toHaveLength(3);
    expect(scoredMatch.games[0].mapOrMode).toBe("Mirage");

    // Add and delete custom node safely
    const withCustom = await addCustomMatchAction({
      slug,
      token: adminToken,
      code: "SHOW-1",
      bracketSection: "custom",
      round: 1,
      bestOf: 1,
    });
    const customNode = withCustom.matches.find((m) => m.code === "SHOW-1")!;
    const afterDelete = await deleteMatchNodeAction({
      slug,
      token: adminToken,
      matchId: customNode.id,
    });
    expect(afterDelete.matches.find((m) => m.code === "SHOW-1")).toBeUndefined();
  });
});
