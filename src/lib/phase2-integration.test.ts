import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  getSessionUserByToken,
  getUserDashboard,
  loginUser,
  registerUser,
} from "./auth";
import {
  advanceFfaTopTeamsAction,
  createTournament,
  generateBracketAction,
  generateFfaLobbiesAction,
  getTournamentSnapshot,
  joinTeamByInviteCode,
  joinTournamentAsCaptain,
  submitCaptainMatchReport,
  toggleTeamCheckIn,
  updateTournamentConfig,
  upsertFfaGameScoresAction,
} from "./tournament-service";

const TEST_DB_PATH = path.resolve(
  process.cwd(),
  `tmp-phase2-test-${process.pid}-${Date.now()}.db`,
);

describe("Phase 2 Auth, Public Join, Score Reports, and FFA Lobbies", () => {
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
          // ignore lock timing on Windows
        }
      }
    }
  });

  it("supports account registration, session auth, public join/invites, check-in, and mutual/disputed score reports", async () => {
    const org = await registerUser({
      email: "organizer@example.com",
      username: "Organizer",
      password: "password123",
    });
    const capA = await registerUser({
      email: "capA@example.com",
      username: "CaptainA",
      password: "password123",
    });
    const capB = await registerUser({
      email: "capB@example.com",
      username: "CaptainB",
      password: "password123",
    });
    const teammateA = await registerUser({
      email: "mateA@example.com",
      username: "MateA",
      password: "password123",
    });
    const capC = await registerUser({
      email: "capC@example.com",
      username: "CaptainC",
      password: "password123",
    });
    const capD = await registerUser({
      email: "capD@example.com",
      username: "CaptainD",
      password: "password123",
    });

    // Session cookie round-trip & login verification
    const sessUser = await getSessionUserByToken(org.sessionToken);
    expect(sessUser?.id).toBe(org.user.id);
    const loggedIn = await loginUser({
      email: "organizer@example.com",
      password: "password123",
    });
    expect(loggedIn.user.username).toBe("Organizer");

    // Organizer creates tournament owned by their userId
    const { snapshot } = await createTournament({
      title: "Community Champions Cup",
      gameTitle: "Valorant",
      teamCount: 4,
      playersPerTeam: 2,
      subsPerTeam: 1,
      defaultBestOf: 3,
      formatType: "single_elimination",
      ownerUserId: org.user.id,
      registrationOpen: true,
      allowSelfReport: true,
    });
    const slug = snapshot.tournament.slug;

    // Owner is recognized as admin without ?token=
    const ownerView = await getTournamentSnapshot(slug, null, org.user);
    expect(ownerView.isAdmin).toBe(true);

    // Open check-in
    await updateTournamentConfig(
      slug,
      null,
      { checkInOpen: true },
      org.user.id,
      org.user,
    );

    // Captains join publicly
    const afterJoinA = await joinTournamentAsCaptain({
      slug,
      user: capA.user,
      name: "Alpha",
      tag: "ALP",
    });
    const teamA = afterJoinA.teams.find((t) => t.name === "Alpha")!;
    expect(teamA.inviteCode).toBeTruthy();

    // Teammate joins Alpha via invite code
    const afterMate = await joinTeamByInviteCode({
      slug,
      user: teammateA.user,
      inviteCode: teamA.inviteCode!,
      gamerTag: "MateA_IGN",
    });
    const updatedAlpha = afterMate.teams.find((t) => t.id === teamA.id)!;
    expect(updatedAlpha.members).toHaveLength(2);

    await joinTournamentAsCaptain({ slug, user: capB.user, name: "Bravo", tag: "BRV" });
    await joinTournamentAsCaptain({ slug, user: capC.user, name: "Charlie", tag: "CHR" });
    const fullSnap = await joinTournamentAsCaptain({
      slug,
      user: capD.user,
      name: "Delta",
      tag: "DLT",
    });

    // Check-in toggle by Captain A
    const afterCheckin = await toggleTeamCheckIn({
      slug,
      teamId: teamA.id,
      checkedIn: true,
      user: capA.user,
    });
    expect(afterCheckin.teams.find((t) => t.id === teamA.id)?.checkedIn).toBe(true);

    // Dashboard shows hosted and joined tournaments
    const orgDash = await getUserDashboard(org.user.id);
    expect(orgDash.hosted).toHaveLength(1);
    const mateDash = await getUserDashboard(teammateA.user.id);
    expect(mateDash.joined).toHaveLength(1);

    // Generate Single Elim bracket
    const bracketSnap = await generateBracketAction({
      slug,
      token: null,
      userId: org.user.id,
      currentUser: org.user,
    });
    const r1 = bracketSnap.matches.filter((m) => m.round === 1);
    expect(r1).toHaveLength(2);

    // Identify captains of R1-M1 (Seeds 1 vs 4 -> Alpha vs Delta)
    const m1 = r1[0];
    const sideATeam = fullSnap.teams.find((t) => t.id === m1.sideATeamId)!;
    const sideBTeam = fullSnap.teams.find((t) => t.id === m1.sideBTeamId)!;
    const userMap = new Map([
      [capA.user.id, capA.user],
      [capB.user.id, capB.user],
      [capC.user.id, capC.user],
      [capD.user.id, capD.user],
    ]);
    const m1CapA = userMap.get(sideATeam.captainUserId!)!;
    const m1CapB = userMap.get(sideBTeam.captainUserId!)!;

    // Mutual matching report -> auto-completes match
    await submitCaptainMatchReport({
      slug,
      matchId: m1.id,
      user: m1CapA,
      sideAScore: 2,
      sideBScore: 1,
    });
    const m1DoneSnap = await submitCaptainMatchReport({
      slug,
      matchId: m1.id,
      user: m1CapB,
      sideAScore: 2,
      sideBScore: 1,
    });
    const m1Updated = m1DoneSnap.matches.find((m) => m.id === m1.id)!;
    expect(m1Updated.status).toBe("completed");
    expect(m1Updated.winnerTeamId).toBe(m1.sideATeamId);

    // M2 conflicting report -> flags disputed
    const m2 = r1[1];
    const m2SideA = fullSnap.teams.find((t) => t.id === m2.sideATeamId)!;
    const m2SideB = fullSnap.teams.find((t) => t.id === m2.sideBTeamId)!;
    await submitCaptainMatchReport({
      slug,
      matchId: m2.id,
      user: userMap.get(m2SideA.captainUserId!)!,
      sideAScore: 2,
      sideBScore: 0,
    });
    const disputedSnap = await submitCaptainMatchReport({
      slug,
      matchId: m2.id,
      user: userMap.get(m2SideB.captainUserId!)!,
      sideAScore: 0,
      sideBScore: 2,
    });
    const m2Disputed = disputedSnap.matches.find((m) => m.id === m2.id)!;
    expect(m2Disputed.status).toBe("disputed");
    expect(m2Disputed.reports).toHaveLength(2);
  });

  it("runs FFA Lobby generation, game scoring, and Top-N playoff bracket advancement", async () => {
    const org = await registerUser({
      email: "ffa-host@example.com",
      username: "FfaHost",
      password: "password123",
    });

    const { snapshot, adminToken } = await createTournament({
      title: "Apex Global FFA",
      gameTitle: "Apex Legends",
      teamCount: 8,
      playersPerTeam: 3,
      formatType: "ffa_lobbies",
      ownerUserId: org.user.id,
    });
    const slug = snapshot.tournament.slug;

    for (let i = 1; i <= 4; i++) {
      const u = await registerUser({
        email: `ffa-p${i}@example.com`,
        username: `FfaCap${i}`,
        password: "password123",
      });
      await joinTournamentAsCaptain({
        slug,
        user: u.user,
        name: `Squad ${i}`,
        tag: `SQ${i}`,
      });
    }

    const lobbiesSnap = await generateFfaLobbiesAction({
      slug,
      token: adminToken,
      teamsPerLobby: 4,
      gamesCount: 2,
      pointsPerKill: 1,
    });
    expect(lobbiesSnap.ffaLobbies).toHaveLength(1);
    const lobby = lobbiesSnap.ffaLobbies[0];

    const scoredSnap = await upsertFfaGameScoresAction({
      slug,
      token: adminToken,
      lobbyId: lobby.id,
      gameNumber: 1,
      entries: lobby.standings.map((row, idx) => ({
        teamId: row.teamId,
        placement: idx + 1,
        kills: 5 - idx,
      })),
    });
    expect(scoredSnap.ffaLobbies[0].standings[0].totalPoints).toBe(17); // 1st (12) + 5 kills

    // Advance Top 2 to Single Elimination Playoffs
    const advancedSnap = await advanceFfaTopTeamsAction({
      slug,
      token: adminToken,
      sourceStageId: lobby.stageId,
      topPerLobby: 2,
      targetFormat: "single_elimination",
      bestOf: 3,
    });
    expect(advancedSnap.stages).toHaveLength(2);
    expect(advancedSnap.matches).toHaveLength(1); // 2-team Grand Final
    expect(advancedSnap.matches[0].sideATeamId).toBe(
      scoredSnap.ffaLobbies[0].standings[0].teamId,
    );
  });
});
