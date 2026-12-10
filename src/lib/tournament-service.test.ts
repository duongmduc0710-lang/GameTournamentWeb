import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTournament,
  generateBracketAction,
  getTournamentSnapshot,
  mutateMatchAction,
  replaceImportedTeams,
  ServiceError,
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
});
