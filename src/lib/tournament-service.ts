import crypto from "node:crypto";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { ensureSchema, getDb } from "@/db";
import {
  auditLogs,
  ffaGameScores,
  ffaLobbies,
  ffaLobbyTeams,
  matchGames,
  matches,
  matchReports,
  stages,
  teamMembers,
  teams,
  tournaments,
  type BracketSection,
  type FfaLobbyRow,
  type FormatType,
  type MatchGameRow,
  type MatchReportRow,
  type MatchRow,
  type MatchStatus,
  type SlotSide,
  type TournamentStatus,
} from "@/db/schema";
import { generateAdminToken, hashAdminToken, verifyAdminToken } from "./admin-auth";
import type { PublicUser } from "./auth";
import {
  applyMatchUpdate,
  assignOrSwapMatchSlot,
  computeStandings,
  deleteMatchNode,
  generateBracketForFormat,
  generateNextSwissRound,
  newId,
  rerouteMatchTarget,
  swapMatchSides,
  swapSlotsAcrossMatches,
  type CascadeConflict,
  type EngineMatch,
  type EngineTeam,
  type TeamStanding,
} from "./bracket-engine";
import { publishTournamentEvent } from "./events";
import {
  computeFfaLobbyStandings,
  DEFAULT_PLACEMENT_POINTS,
  parsePlacementPoints,
  snakeDistributeTeams,
  type FfaStandingRow,
} from "./ffa-engine";
import type { ParsedRosterMember } from "./roster-io";
import { createTournamentSlug } from "./slug";

export interface TeamWithMembers extends EngineTeam {
  captainUserId: string | null;
  inviteCode: string | null;
  members: Array<{
    id: string;
    userId: string | null;
    slotIndex: number;
    role: "starter" | "sub";
    gamerTag: string;
    contact: string;
  }>;
}

export interface MatchWithGames extends MatchRow {
  games: MatchGameRow[];
  reports: MatchReportRow[];
}

export interface FfaLobbyView extends FfaLobbyRow {
  placementPoints: Record<number, number>;
  standings: FfaStandingRow[];
}

export interface TournamentSnapshot {
  tournament: Omit<typeof tournaments.$inferSelect, "adminTokenHash">;
  isAdmin: boolean;
  currentUser: PublicUser | null;
  myTeamId: string | null;
  teams: TeamWithMembers[];
  stages: (typeof stages.$inferSelect)[];
  matches: MatchWithGames[];
  ffaLobbies: FfaLobbyView[];
  standings: TeamStanding[];
  auditLogs: (typeof auditLogs.$inferSelect)[];
}

export class ServiceError extends Error {
  status: number;
  conflicts?: CascadeConflict[];

  constructor(message: string, status = 400, conflicts?: CascadeConflict[]) {
    super(message);
    this.status = status;
    this.conflicts = conflicts;
  }
}

export function extractAdminToken(request: Request): string | null {
  const headerToken = request.headers.get("x-admin-token");
  if (headerToken) return headerToken.trim();

  const authHeader = request.headers.get("authorization");
  if (authHeader?.toLowerCase().startsWith("bearer ")) {
    return authHeader.slice(7).trim();
  }

  try {
    const url = new URL(request.url);
    const queryToken = url.searchParams.get("token");
    if (queryToken) return queryToken.trim();
  } catch {
    // ignore invalid URL
  }

  return null;
}

function generateInviteCode(): string {
  return crypto.randomBytes(4).toString("hex").toUpperCase();
}

async function addAuditLog(params: {
  tournamentId: string;
  action: string;
  summary: string;
  payload?: Record<string, unknown>;
  actor?: string;
}) {
  const db = getDb();
  await db.insert(auditLogs).values({
    id: newId(),
    tournamentId: params.tournamentId,
    action: params.action,
    actor: params.actor ?? "Admin",
    summary: params.summary,
    payloadJson: JSON.stringify(params.payload ?? {}),
    createdAt: new Date().toISOString(),
  });
}

async function getTournamentOrThrow(slug: string) {
  await ensureSchema();
  const db = getDb();
  const [row] = await db
    .select()
    .from(tournaments)
    .where(eq(tournaments.slug, slug));
  if (!row) {
    throw new ServiceError("Tournament not found.", 404);
  }
  return row;
}

export async function requireAdminTournament(
  slug: string,
  token: string | null,
  userId?: string | null,
) {
  const row = await getTournamentOrThrow(slug);
  const validToken = verifyAdminToken(token, row.adminTokenHash);
  const validOwner = Boolean(userId && row.ownerUserId === userId);
  if (!validToken && !validOwner) {
    throw new ServiceError("Invalid or missing admin authorization.", 401);
  }
  return row;
}

export async function listPublicTournaments() {
  await ensureSchema();
  const db = getDb();
  return db
    .select({
      id: tournaments.id,
      slug: tournaments.slug,
      title: tournaments.title,
      gameTitle: tournaments.gameTitle,
      description: tournaments.description,
      teamCount: tournaments.teamCount,
      playersPerTeam: tournaments.playersPerTeam,
      subsPerTeam: tournaments.subsPerTeam,
      defaultBestOf: tournaments.defaultBestOf,
      formatType: tournaments.formatType,
      timezone: tournaments.timezone,
      startsAt: tournaments.startsAt,
      registrationOpen: tournaments.registrationOpen,
      checkInOpen: tournaments.checkInOpen,
      status: tournaments.status,
      createdAt: tournaments.createdAt,
    })
    .from(tournaments)
    .orderBy(desc(tournaments.createdAt))
    .limit(50);
}

export async function createTournament(input: {
  title: string;
  gameTitle: string;
  description?: string;
  teamCount: number;
  playersPerTeam: number;
  subsPerTeam?: number;
  defaultBestOf?: number;
  formatType: FormatType;
  timezone?: string;
  startsAt?: string | null;
  rulesText?: string;
  ownerUserId?: string | null;
  registrationOpen?: boolean;
  allowSelfReport?: boolean;
}) {
  await ensureSchema();
  const db = getDb();
  const now = new Date().toISOString();
  const id = newId();
  const slug = createTournamentSlug(input.title);
  const adminToken = generateAdminToken();
  const adminTokenHash = hashAdminToken(adminToken);

  await db.insert(tournaments).values({
    id,
    slug,
    adminTokenHash,
    ownerUserId: input.ownerUserId ?? null,
    title: input.title.trim(),
    gameTitle: input.gameTitle.trim(),
    description: (input.description ?? "").trim(),
    teamCount: input.teamCount,
    playersPerTeam: input.playersPerTeam,
    subsPerTeam: input.subsPerTeam ?? 0,
    defaultBestOf: input.defaultBestOf ?? 3,
    formatType: input.formatType,
    timezone: input.timezone ?? "UTC",
    startsAt: input.startsAt ?? null,
    rulesText: (input.rulesText ?? "").trim(),
    configLocked: false,
    registrationOpen: input.registrationOpen ?? true,
    checkInOpen: false,
    allowSelfReport: input.allowSelfReport ?? true,
    status: "setup",
    createdAt: now,
    updatedAt: now,
  });

  await addAuditLog({
    tournamentId: id,
    action: "CREATE_TOURNAMENT",
    summary: `Created "${input.title.trim()}" (${input.teamCount} teams, ${input.playersPerTeam}v${input.playersPerTeam}, ${input.formatType}).`,
    payload: {
      teamCount: input.teamCount,
      playersPerTeam: input.playersPerTeam,
      subsPerTeam: input.subsPerTeam ?? 0,
      formatType: input.formatType,
    },
  });

  const snapshot = await getTournamentSnapshot(slug, adminToken, null);
  return {
    snapshot,
    adminToken,
  };
}

export async function getTournamentSnapshot(
  slug: string,
  adminToken?: string | null,
  currentUser?: PublicUser | null,
): Promise<TournamentSnapshot> {
  const t = await getTournamentOrThrow(slug);
  const db = getDb();
  const isAdmin =
    verifyAdminToken(adminToken, t.adminTokenHash) ||
    Boolean(currentUser && t.ownerUserId === currentUser.id);

  const [teamRows, stageRows, matchRows, lobbyRows, logRows] = await Promise.all([
    db
      .select()
      .from(teams)
      .where(eq(teams.tournamentId, t.id))
      .orderBy(asc(teams.seed)),
    db
      .select()
      .from(stages)
      .where(eq(stages.tournamentId, t.id))
      .orderBy(asc(stages.stageOrder)),
    db
      .select()
      .from(matches)
      .where(eq(matches.tournamentId, t.id))
      .orderBy(asc(matches.round), asc(matches.position)),
    db
      .select()
      .from(ffaLobbies)
      .where(eq(ffaLobbies.tournamentId, t.id))
      .orderBy(asc(ffaLobbies.lobbyOrder)),
    db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.tournamentId, t.id))
      .orderBy(desc(auditLogs.createdAt))
      .limit(100),
  ]);

  const teamIdsList = teamRows.map((tm) => tm.id);
  const memberRows =
    teamIdsList.length > 0
      ? await db
          .select()
          .from(teamMembers)
          .where(inArray(teamMembers.teamId, teamIdsList))
          .orderBy(asc(teamMembers.slotIndex))
      : [];

  const membersByTeam = new Map<string, TeamWithMembers["members"]>();
  for (const m of memberRows) {
    const list = membersByTeam.get(m.teamId) ?? [];
    list.push({
      id: m.id,
      userId: m.userId,
      slotIndex: m.slotIndex,
      role: m.role,
      gamerTag: m.gamerTag,
      contact: m.contact,
    });
    membersByTeam.set(m.teamId, list);
  }

  const matchIdsList = matchRows.map((m) => m.id);
  const [gameRows, reportRows] =
    matchIdsList.length > 0
      ? await Promise.all([
          db
            .select()
            .from(matchGames)
            .where(inArray(matchGames.matchId, matchIdsList))
            .orderBy(asc(matchGames.gameNumber)),
          db
            .select()
            .from(matchReports)
            .where(inArray(matchReports.matchId, matchIdsList)),
        ])
      : [[], []];

  const gamesByMatch = new Map<string, MatchGameRow[]>();
  for (const g of gameRows) {
    const list = gamesByMatch.get(g.matchId) ?? [];
    list.push(g);
    gamesByMatch.set(g.matchId, list);
  }

  const reportsByMatch = new Map<string, MatchReportRow[]>();
  for (const r of reportRows) {
    const list = reportsByMatch.get(r.matchId) ?? [];
    list.push(r);
    reportsByMatch.set(r.matchId, list);
  }

  // Find current user's team if signed in
  let myTeamId: string | null = null;
  if (currentUser) {
    const directCaptain = teamRows.find(
      (tm) => tm.captainUserId === currentUser.id,
    );
    if (directCaptain) {
      myTeamId = directCaptain.id;
    } else {
      const memberMatch = memberRows.find((m) => m.userId === currentUser.id);
      if (memberMatch) myTeamId = memberMatch.teamId;
    }
  }

  const teamsWithMembers: TeamWithMembers[] = teamRows.map((tm) => {
    const canSeeInvite = isAdmin || (myTeamId !== null && myTeamId === tm.id);
    return {
      id: tm.id,
      seed: tm.seed,
      name: tm.name,
      tag: tm.tag,
      checkedIn: tm.checkedIn,
      captainUserId: tm.captainUserId,
      inviteCode: canSeeInvite ? tm.inviteCode : null,
      members: membersByTeam.get(tm.id) ?? [],
    };
  });

  const matchesWithGames: MatchWithGames[] = matchRows.map((m) => ({
    ...m,
    games: gamesByMatch.get(m.id) ?? [],
    reports: reportsByMatch.get(m.id) ?? [],
  }));

  // Build FFA lobbies & standings
  const lobbyIds = lobbyRows.map((l) => l.id);
  const [lobbyEntryRows, lobbyScoreRows] =
    lobbyIds.length > 0
      ? await Promise.all([
          db
            .select()
            .from(ffaLobbyTeams)
            .where(inArray(ffaLobbyTeams.lobbyId, lobbyIds))
            .orderBy(asc(ffaLobbyTeams.slotNumber)),
          db
            .select()
            .from(ffaGameScores)
            .where(inArray(ffaGameScores.lobbyId, lobbyIds)),
        ])
      : [[], []];

  const teamById = new Map(teamsWithMembers.map((tm) => [tm.id, tm]));
  const ffaLobbyViews: FfaLobbyView[] = lobbyRows.map((lobby) => {
    const placementPoints = parsePlacementPoints(lobby.placementPointsJson);
    const entries = lobbyEntryRows
      .filter((e) => e.lobbyId === lobby.id)
      .map((e) => {
        const team = teamById.get(e.teamId);
        return team ? { team, slotNumber: e.slotNumber } : null;
      })
      .filter((x): x is { team: TeamWithMembers; slotNumber: number } =>
        Boolean(x),
      );
    const scores = lobbyScoreRows.filter((s) => s.lobbyId === lobby.id);
    const lobbyStandings = computeFfaLobbyStandings({
      teams: entries,
      scores,
      gamesCount: lobby.gamesCount,
      pointsPerKill: lobby.pointsPerKill,
      placementPoints,
    });
    return {
      ...lobby,
      placementPoints,
      standings: lobbyStandings,
    };
  });

  const standings = computeStandings(teamsWithMembers, matchRows);

  const { adminTokenHash: _hidden, ...publicTournament } = t;
  void _hidden;

  return {
    tournament: publicTournament,
    isAdmin,
    currentUser: currentUser ?? null,
    myTeamId,
    teams: teamsWithMembers,
    stages: stageRows,
    matches: matchesWithGames,
    ffaLobbies: ffaLobbyViews,
    standings,
    auditLogs: logRows,
  };
}

export async function updateTournamentConfig(
  slug: string,
  token: string | null,
  patch: Partial<{
    title: string;
    gameTitle: string;
    description: string;
    teamCount: number;
    playersPerTeam: number;
    subsPerTeam: number;
    defaultBestOf: number;
    formatType: FormatType;
    timezone: string;
    startsAt: string | null;
    rulesText: string;
    registrationOpen: boolean;
    checkInOpen: boolean;
    allowSelfReport: boolean;
    status: TournamentStatus;
  }>,
  userId?: string | null,
  currentUser?: PublicUser | null,
) {
  const t = await requireAdminTournament(slug, token, userId);
  const db = getDb();
  const now = new Date().toISOString();

  const existingTeams = await db
    .select({ id: teams.id })
    .from(teams)
    .where(eq(teams.tournamentId, t.id));

  if (patch.teamCount !== undefined && patch.teamCount < existingTeams.length) {
    throw new ServiceError(
      `Cannot lower team count to ${patch.teamCount} while ${existingTeams.length} teams are registered.`,
      400,
    );
  }

  await db
    .update(tournaments)
    .set({
      ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
      ...(patch.gameTitle !== undefined
        ? { gameTitle: patch.gameTitle.trim() }
        : {}),
      ...(patch.description !== undefined
        ? { description: patch.description.trim() }
        : {}),
      ...(patch.teamCount !== undefined ? { teamCount: patch.teamCount } : {}),
      ...(patch.playersPerTeam !== undefined
        ? { playersPerTeam: patch.playersPerTeam }
        : {}),
      ...(patch.subsPerTeam !== undefined
        ? { subsPerTeam: patch.subsPerTeam }
        : {}),
      ...(patch.defaultBestOf !== undefined
        ? { defaultBestOf: patch.defaultBestOf }
        : {}),
      ...(patch.formatType !== undefined ? { formatType: patch.formatType } : {}),
      ...(patch.timezone !== undefined ? { timezone: patch.timezone } : {}),
      ...(patch.startsAt !== undefined ? { startsAt: patch.startsAt } : {}),
      ...(patch.rulesText !== undefined ? { rulesText: patch.rulesText } : {}),
      ...(patch.registrationOpen !== undefined
        ? { registrationOpen: patch.registrationOpen }
        : {}),
      ...(patch.checkInOpen !== undefined
        ? { checkInOpen: patch.checkInOpen }
        : {}),
      ...(patch.allowSelfReport !== undefined
        ? { allowSelfReport: patch.allowSelfReport }
        : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      updatedAt: now,
    })
    .where(eq(tournaments.id, t.id));

  await addAuditLog({
    tournamentId: t.id,
    action: "UPDATE_CONFIG",
    summary: "Updated tournament settings and rules.",
    payload: patch as Record<string, unknown>,
  });

  publishTournamentEvent({
    type: "tournament.updated",
    tournamentSlug: slug,
    timestamp: now,
  });

  return getTournamentSnapshot(slug, token, currentUser);
}

export async function replaceImportedTeams(params: {
  slug: string;
  token: string | null;
  userId?: string | null;
  currentUser?: PublicUser | null;
  importedTeams: Array<{
    seed: number;
    name: string;
    tag: string;
    members: ParsedRosterMember[];
  }>;
  sourceLabel: string;
  importBehavior?: "replace" | "append";
}) {
  const t = await requireAdminTournament(params.slug, params.token, params.userId);
  const db = getDb();
  const now = new Date().toISOString();
  const behavior = params.importBehavior ?? "replace";

  const existingTeams = await db
    .select()
    .from(teams)
    .where(eq(teams.tournamentId, t.id));

  if (behavior === "append") {
    if (existingTeams.length + params.importedTeams.length > t.teamCount) {
      throw new ServiceError(
        `Appending ${params.importedTeams.length} teams to ${existingTeams.length} existing teams exceeds the ${t.teamCount}-team limit.`,
        400,
      );
    }

    const existingNames = new Set(
      existingTeams.map((tm) => tm.name.trim().toLowerCase()),
    );
    let nextSeed =
      existingTeams.reduce((mx, tm) => Math.max(mx, tm.seed), 0) + 1;

    for (const item of params.importedTeams) {
      const nameTrimmed = item.name.trim();
      if (existingNames.has(nameTrimmed.toLowerCase())) {
        throw new ServiceError(
          `Team "${nameTrimmed}" already exists in this tournament.`,
          400,
        );
      }
      existingNames.add(nameTrimmed.toLowerCase());

      const teamId = newId();
      await db.insert(teams).values({
        id: teamId,
        tournamentId: t.id,
        captainUserId: null,
        inviteCode: generateInviteCode(),
        seed: nextSeed++,
        name: nameTrimmed,
        tag: item.tag.trim() || nameTrimmed.slice(0, 4).toUpperCase(),
        checkedIn: true,
        createdAt: now,
      });

      for (const m of item.members) {
        await db.insert(teamMembers).values({
          id: newId(),
          teamId,
          userId: null,
          slotIndex: m.slotIndex,
          role: m.role,
          gamerTag: m.gamerTag.trim(),
          contact: "",
        });
      }
    }

    if (
      t.status === "setup" &&
      existingTeams.length + params.importedTeams.length >= 2
    ) {
      await db
        .update(tournaments)
        .set({ status: "ready", updatedAt: now })
        .where(eq(tournaments.id, t.id));
    }

    await addAuditLog({
      tournamentId: t.id,
      action: "IMPORT_TEAMS",
      summary: `Added ${params.importedTeams.length} teams from ${params.sourceLabel}.`,
      payload: {
        count: params.importedTeams.length,
        source: params.sourceLabel,
        behavior,
      },
    });

    publishTournamentEvent({
      type: "teams.updated",
      tournamentSlug: params.slug,
      timestamp: now,
    });

    return getTournamentSnapshot(params.slug, params.token, params.currentUser);
  }

  if (params.importedTeams.length > t.teamCount) {
    throw new ServiceError(
      `Cannot import ${params.importedTeams.length} teams; tournament limit is ${t.teamCount}.`,
      400,
    );
  }

  await db.delete(ffaLobbies).where(eq(ffaLobbies.tournamentId, t.id));
  await db.delete(matches).where(eq(matches.tournamentId, t.id));
  await db.delete(stages).where(eq(stages.tournamentId, t.id));
  await db.delete(teams).where(eq(teams.tournamentId, t.id));

  for (let i = 0; i < params.importedTeams.length; i++) {
    const item = params.importedTeams[i];
    const teamId = newId();
    await db.insert(teams).values({
      id: teamId,
      tournamentId: t.id,
      captainUserId: null,
      inviteCode: generateInviteCode(),
      seed: item.seed > 0 ? item.seed : i + 1,
      name: item.name.trim(),
      tag: item.tag.trim() || item.name.trim().slice(0, 4).toUpperCase(),
      checkedIn: true,
      createdAt: now,
    });

    for (const m of item.members) {
      await db.insert(teamMembers).values({
        id: newId(),
        teamId,
        userId: null,
        slotIndex: m.slotIndex,
        role: m.role,
        gamerTag: m.gamerTag.trim(),
        contact: "",
      });
    }
  }

  if (params.importedTeams.length >= 2) {
    await db
      .update(tournaments)
      .set({ status: "ready", configLocked: false, updatedAt: now })
      .where(eq(tournaments.id, t.id));
  }

  await addAuditLog({
    tournamentId: t.id,
    action: "IMPORT_TEAMS",
    summary: `Imported ${params.importedTeams.length} teams from ${params.sourceLabel}.`,
    payload: {
      count: params.importedTeams.length,
      source: params.sourceLabel,
      behavior,
    },
  });

  publishTournamentEvent({
    type: "teams.updated",
    tournamentSlug: params.slug,
    timestamp: now,
  });

  return getTournamentSnapshot(params.slug, params.token, params.currentUser);
}

export async function addOrUpdateSingleTeam(params: {
  slug: string;
  token: string | null;
  userId?: string | null;
  currentUser?: PublicUser | null;
  teamId?: string;
  seed: number;
  name: string;
  tag: string;
  members: Array<{ slotIndex: number; role: "starter" | "sub"; gamerTag: string }>;
}) {
  const t = await requireAdminTournament(params.slug, params.token, params.userId);
  const db = getDb();
  const now = new Date().toISOString();

  if (params.teamId) {
    await db
      .update(teams)
      .set({
        seed: params.seed,
        name: params.name.trim(),
        tag: params.tag.trim() || params.name.trim().slice(0, 4).toUpperCase(),
      })
      .where(eq(teams.id, params.teamId));

    await db.delete(teamMembers).where(eq(teamMembers.teamId, params.teamId));
    for (const m of params.members) {
      if (!m.gamerTag.trim()) continue;
      await db.insert(teamMembers).values({
        id: newId(),
        teamId: params.teamId,
        userId: null,
        slotIndex: m.slotIndex,
        role: m.role,
        gamerTag: m.gamerTag.trim(),
        contact: "",
      });
    }

    await addAuditLog({
      tournamentId: t.id,
      action: "UPDATE_TEAM",
      summary: `Updated team "${params.name.trim()}" (Seed #${params.seed}).`,
    });
  } else {
    const existing = await db
      .select({ id: teams.id })
      .from(teams)
      .where(eq(teams.tournamentId, t.id));
    if (existing.length >= t.teamCount) {
      throw new ServiceError(
        `Tournament is full (${t.teamCount} teams max). Increase team count in Team config first.`,
        400,
      );
    }

    const teamId = newId();
    await db.insert(teams).values({
      id: teamId,
      tournamentId: t.id,
      captainUserId: null,
      inviteCode: generateInviteCode(),
      seed: params.seed,
      name: params.name.trim(),
      tag: params.tag.trim() || params.name.trim().slice(0, 4).toUpperCase(),
      checkedIn: true,
      createdAt: now,
    });

    for (const m of params.members) {
      if (!m.gamerTag.trim()) continue;
      await db.insert(teamMembers).values({
        id: newId(),
        teamId,
        userId: null,
        slotIndex: m.slotIndex,
        role: m.role,
        gamerTag: m.gamerTag.trim(),
        contact: "",
      });
    }

    await addAuditLog({
      tournamentId: t.id,
      action: "ADD_TEAM",
      summary: `Added team "${params.name.trim()}" (Seed #${params.seed}).`,
    });
  }

  publishTournamentEvent({
    type: "teams.updated",
    tournamentSlug: params.slug,
    timestamp: now,
  });

  return getTournamentSnapshot(params.slug, params.token, params.currentUser);
}

export async function deleteTeam(
  slug: string,
  token: string | null,
  teamId: string,
  userId?: string | null,
  currentUser?: PublicUser | null,
) {
  const t = await requireAdminTournament(slug, token, userId);
  const db = getDb();
  const [team] = await db.select().from(teams).where(eq(teams.id, teamId));
  if (!team || team.tournamentId !== t.id) {
    throw new ServiceError("Team not found.", 404);
  }
  await db.delete(teams).where(eq(teams.id, teamId));
  const affectedMatches = await db
    .select()
    .from(matches)
    .where(eq(matches.tournamentId, t.id));
  for (const m of affectedMatches) {
    if (m.status === "ready" && (!m.sideATeamId || !m.sideBTeamId)) {
      await db
        .update(matches)
        .set({ status: "pending", updatedAt: new Date().toISOString() })
        .where(eq(matches.id, m.id));
    }
  }
  await addAuditLog({
    tournamentId: t.id,
    action: "DELETE_TEAM",
    summary: `Removed team "${team.name}".`,
  });
  publishTournamentEvent({
    type: "teams.updated",
    tournamentSlug: slug,
    timestamp: new Date().toISOString(),
  });
  return getTournamentSnapshot(slug, token, currentUser);
}

export async function joinTournamentAsCaptain(params: {
  slug: string;
  user: PublicUser;
  name: string;
  tag?: string;
  members?: Array<{ slotIndex: number; role: "starter" | "sub"; gamerTag: string }>;
}) {
  const t = await getTournamentOrThrow(params.slug);
  if (!t.registrationOpen) {
    throw new ServiceError("Registration is currently closed for this tournament.", 403);
  }

  const db = getDb();
  const existingTeams = await db
    .select()
    .from(teams)
    .where(eq(teams.tournamentId, t.id));

  if (existingTeams.length >= t.teamCount) {
    throw new ServiceError(
      `Tournament is full (${t.teamCount} teams maximum).`,
      400,
    );
  }

  if (existingTeams.some((tm) => tm.captainUserId === params.user.id)) {
    throw new ServiceError("You already registered a team in this tournament.", 409);
  }

  const existingIds = existingTeams.map((tm) => tm.id);
  if (existingIds.length > 0) {
    const memberHit = await db
      .select()
      .from(teamMembers)
      .where(
        and(
          inArray(teamMembers.teamId, existingIds),
          eq(teamMembers.userId, params.user.id),
        ),
      );
    if (memberHit.length > 0) {
      throw new ServiceError("You are already on a roster in this tournament.", 409);
    }
  }

  const cleanName = params.name.trim();
  if (
    existingTeams.some(
      (tm) => tm.name.trim().toLowerCase() === cleanName.toLowerCase(),
    )
  ) {
    throw new ServiceError(`Team "${cleanName}" is already registered.`, 409);
  }

  const now = new Date().toISOString();
  const teamId = newId();
  const inviteCode = generateInviteCode();
  const nextSeed =
    existingTeams.reduce((mx, tm) => Math.max(mx, tm.seed), 0) + 1;

  await db.insert(teams).values({
    id: teamId,
    tournamentId: t.id,
    captainUserId: params.user.id,
    inviteCode,
    seed: nextSeed,
    name: cleanName,
    tag: (params.tag ?? "").trim() || cleanName.slice(0, 4).toUpperCase(),
    checkedIn: !t.checkInOpen,
    createdAt: now,
  });

  // Always link the captain as Starter #1 unless custom members already cover it
  const suppliedMembers = (params.members ?? []).filter((m) => m.gamerTag.trim());
  if (suppliedMembers.length > 0) {
    for (let i = 0; i < suppliedMembers.length; i++) {
      const m = suppliedMembers[i];
      await db.insert(teamMembers).values({
        id: newId(),
        teamId,
        userId: i === 0 ? params.user.id : null,
        slotIndex: m.slotIndex,
        role: m.role,
        gamerTag: m.gamerTag.trim(),
        contact: "",
      });
    }
  } else {
    await db.insert(teamMembers).values({
      id: newId(),
      teamId,
      userId: params.user.id,
      slotIndex: 1,
      role: "starter",
      gamerTag: params.user.username,
      contact: "",
    });
  }

  if (t.status === "setup" && existingTeams.length + 1 >= 2) {
    await db
      .update(tournaments)
      .set({ status: "ready", updatedAt: now })
      .where(eq(tournaments.id, t.id));
  }

  await addAuditLog({
    tournamentId: t.id,
    action: "PLAYER_JOIN_TEAM",
    actor: params.user.username,
    summary: `${params.user.username} registered team "${cleanName}".`,
  });

  publishTournamentEvent({
    type: "teams.updated",
    tournamentSlug: params.slug,
    timestamp: now,
  });

  return getTournamentSnapshot(params.slug, null, params.user);
}

export async function joinTeamByInviteCode(params: {
  slug: string;
  user: PublicUser;
  inviteCode: string;
  gamerTag?: string;
}) {
  const t = await getTournamentOrThrow(params.slug);
  if (!t.registrationOpen) {
    throw new ServiceError("Registration is closed for this tournament.", 403);
  }

  const db = getDb();
  const normalizedCode = params.inviteCode.trim().toUpperCase();
  const [team] = await db
    .select()
    .from(teams)
    .where(
      and(
        eq(teams.tournamentId, t.id),
        eq(teams.inviteCode, normalizedCode),
      ),
    );

  if (!team) {
    throw new ServiceError("Team invite code not found for this tournament.", 404);
  }

  const allTournamentTeams = await db
    .select({ id: teams.id, captainUserId: teams.captainUserId })
    .from(teams)
    .where(eq(teams.tournamentId, t.id));

  if (allTournamentTeams.some((tm) => tm.captainUserId === params.user.id)) {
    throw new ServiceError("You already captain a team in this tournament.", 409);
  }

  const teamIdsList = allTournamentTeams.map((tm) => tm.id);
  const existingMembers = await db
    .select()
    .from(teamMembers)
    .where(inArray(teamMembers.teamId, teamIdsList));

  if (existingMembers.some((m) => m.userId === params.user.id)) {
    throw new ServiceError("You already joined a roster in this tournament.", 409);
  }

  const targetMembers = existingMembers.filter((m) => m.teamId === team.id);
  const starters = targetMembers.filter((m) => m.role === "starter");
  const subs = targetMembers.filter((m) => m.role === "sub");

  let role: "starter" | "sub";
  let slotIndex: number;
  if (starters.length < t.playersPerTeam) {
    role = "starter";
    slotIndex = starters.length + 1;
  } else if (subs.length < t.subsPerTeam) {
    role = "sub";
    slotIndex = subs.length + 1;
  } else {
    throw new ServiceError(
      `Team "${team.name}" roster is full (${t.playersPerTeam} starters, ${t.subsPerTeam} subs).`,
      400,
    );
  }

  const tagName = (params.gamerTag ?? "").trim() || params.user.username;
  await db.insert(teamMembers).values({
    id: newId(),
    teamId: team.id,
    userId: params.user.id,
    slotIndex,
    role,
    gamerTag: tagName,
    contact: "",
  });

  await addAuditLog({
    tournamentId: t.id,
    action: "TEAM_MEMBER_JOINED",
    actor: params.user.username,
    summary: `${tagName} joined "${team.name}" via invite code.`,
  });

  publishTournamentEvent({
    type: "teams.updated",
    tournamentSlug: params.slug,
    timestamp: new Date().toISOString(),
  });

  return getTournamentSnapshot(params.slug, null, params.user);
}

export async function toggleTeamCheckIn(params: {
  slug: string;
  teamId: string;
  checkedIn: boolean;
  adminToken?: string | null;
  user?: PublicUser | null;
}) {
  const t = await getTournamentOrThrow(params.slug);
  const db = getDb();
  const [team] = await db.select().from(teams).where(eq(teams.id, params.teamId));
  if (!team || team.tournamentId !== t.id) {
    throw new ServiceError("Team not found.", 404);
  }

  const isAdmin =
    verifyAdminToken(params.adminToken, t.adminTokenHash) ||
    Boolean(params.user && t.ownerUserId === params.user.id);
  const isCaptain = Boolean(params.user && team.captainUserId === params.user.id);

  if (!isAdmin && !(t.checkInOpen && isCaptain)) {
    throw new ServiceError(
      "Check-in is currently closed or you do not have permission.",
      403,
    );
  }

  await db
    .update(teams)
    .set({ checkedIn: params.checkedIn })
    .where(eq(teams.id, team.id));

  await addAuditLog({
    tournamentId: t.id,
    action: "TEAM_CHECK_IN",
    actor: params.user?.username ?? "Admin",
    summary: `${team.name} marked as ${params.checkedIn ? "checked in" : "not checked in"}.`,
  });

  publishTournamentEvent({
    type: "teams.updated",
    tournamentSlug: params.slug,
    timestamp: new Date().toISOString(),
  });

  return getTournamentSnapshot(params.slug, params.adminToken, params.user);
}

export async function generateBracketAction(params: {
  slug: string;
  token: string | null;
  userId?: string | null;
  currentUser?: PublicUser | null;
  formatType?: FormatType;
  bestOf?: number;
  finalsBestOf?: number;
  checkedInOnly?: boolean;
  shuffleSeeds?: boolean;
  includeThirdPlace?: boolean;
  grandFinalsReset?: boolean;
  doubleRoundRobin?: boolean;
}) {
  const t = await requireAdminTournament(params.slug, params.token, params.userId);
  const db = getDb();
  const now = new Date().toISOString();

  const allTeamRows = await db
    .select()
    .from(teams)
    .where(eq(teams.tournamentId, t.id))
    .orderBy(asc(teams.seed));

  const filteredTeams = params.checkedInOnly
    ? allTeamRows.filter((tm) => tm.checkedIn)
    : allTeamRows;

  if (filteredTeams.length < 2) {
    throw new ServiceError(
      params.checkedInOnly
        ? "At least 2 checked-in teams are needed to generate a bracket."
        : "Add at least 2 teams before generating a bracket.",
      400,
    );
  }

  let bracketTeams: EngineTeam[] = filteredTeams.map((tm) => ({ ...tm }));
  if (params.shuffleSeeds) {
    for (let i = bracketTeams.length - 1; i > 0; i--) {
      const j = crypto.randomInt(0, i + 1);
      [bracketTeams[i], bracketTeams[j]] = [bracketTeams[j], bracketTeams[i]];
    }
    bracketTeams = bracketTeams.map((tm, idx) => ({ ...tm, seed: idx + 1 }));
  }

  const formatType = params.formatType ?? t.formatType;
  if (formatType === "ffa_lobbies") {
    return generateFfaLobbiesAction({
      slug: params.slug,
      token: params.token,
      userId: params.userId,
      currentUser: params.currentUser,
      teamsPerLobby: Math.min(20, Math.max(4, bracketTeams.length)),
      gamesCount: 4,
      pointsPerKill: 1,
      placementPoints: DEFAULT_PLACEMENT_POINTS,
      stageName: "Lobby Stage",
    });
  }

  const bestOf = params.bestOf ?? t.defaultBestOf;
  const finalsBestOf = params.finalsBestOf ?? bestOf;

  await db.delete(ffaLobbies).where(eq(ffaLobbies.tournamentId, t.id));
  await db.delete(matches).where(eq(matches.tournamentId, t.id));
  await db.delete(stages).where(eq(stages.tournamentId, t.id));

  const stageId = newId();
  await db.insert(stages).values({
    id: stageId,
    tournamentId: t.id,
    name: "Main Stage",
    stageOrder: 1,
    formatType,
    configJson: JSON.stringify({
      bestOf,
      finalsBestOf,
      checkedInOnly: Boolean(params.checkedInOnly),
      shuffleSeeds: Boolean(params.shuffleSeeds),
      includeThirdPlace: Boolean(params.includeThirdPlace),
      grandFinalsReset: params.grandFinalsReset ?? true,
      doubleRoundRobin: Boolean(params.doubleRoundRobin),
    }),
  });

  const generated = generateBracketForFormat({
    formatType,
    tournamentId: t.id,
    stageId,
    teams: bracketTeams,
    bestOf,
    options: {
      finalsBestOf,
      includeThirdPlace: params.includeThirdPlace,
      grandFinalsReset: params.grandFinalsReset,
      doubleRoundRobin: params.doubleRoundRobin,
    },
    now,
  });

  for (const m of generated) {
    await db.insert(matches).values(m);
  }

  await db
    .update(tournaments)
    .set({
      formatType,
      status: "live",
      configLocked: true,
      updatedAt: now,
    })
    .where(eq(tournaments.id, t.id));

  await addAuditLog({
    tournamentId: t.id,
    action: "GENERATE_BRACKET",
    summary: `Generated ${formatType.replace("_", " ")} bracket (${generated.length} matches, Bo${bestOf}).`,
    payload: {
      formatType,
      matchCount: generated.length,
      bestOf,
      finalsBestOf,
      checkedInOnly: Boolean(params.checkedInOnly),
      shuffleSeeds: Boolean(params.shuffleSeeds),
    },
  });

  publishTournamentEvent({
    type: "bracket.generated",
    tournamentSlug: params.slug,
    timestamp: now,
  });

  return getTournamentSnapshot(params.slug, params.token, params.currentUser);
}

export async function swapSlotsAcrossMatchesAction(params: {
  slug: string;
  token: string | null;
  userId?: string | null;
  currentUser?: PublicUser | null;
  matchAId: string;
  slotA: SlotSide;
  matchBId: string;
  slotB: SlotSide;
}) {
  const t = await requireAdminTournament(params.slug, params.token, params.userId);
  const db = getDb();
  const now = new Date().toISOString();

  const allMatches = await db
    .select()
    .from(matches)
    .where(eq(matches.tournamentId, t.id));

  const { matches: updated, changedMatchIds } = swapSlotsAcrossMatches({
    matches: allMatches,
    matchAId: params.matchAId,
    slotA: params.slotA,
    matchBId: params.matchBId,
    slotB: params.slotB,
    now,
  });

  await persistEngineMatches(changedMatchIds, updated);

  const mA = allMatches.find((m) => m.id === params.matchAId);
  const mB = allMatches.find((m) => m.id === params.matchBId);
  await addAuditLog({
    tournamentId: t.id,
    action: "SWAP_SLOTS",
    summary: `Swapped ${mA?.code ?? "?"} Slot ${params.slotA} with ${mB?.code ?? "?"} Slot ${params.slotB}.`,
  });

  publishTournamentEvent({
    type: "match.updated",
    tournamentSlug: params.slug,
    timestamp: now,
  });

  return getTournamentSnapshot(params.slug, params.token, params.currentUser);
}

export async function bulkUpdateRoundBestOfAction(params: {
  slug: string;
  token: string | null;
  userId?: string | null;
  currentUser?: PublicUser | null;
  stageId: string;
  bracketSection: BracketSection;
  round: number;
  bestOf: number;
}) {
  const t = await requireAdminTournament(params.slug, params.token, params.userId);
  const db = getDb();
  const now = new Date().toISOString();

  await db
    .update(matches)
    .set({ bestOf: params.bestOf, updatedAt: now })
    .where(
      and(
        eq(matches.tournamentId, t.id),
        eq(matches.stageId, params.stageId),
        eq(matches.bracketSection, params.bracketSection),
        eq(matches.round, params.round),
      ),
    );

  await addAuditLog({
    tournamentId: t.id,
    action: "BULK_ROUND_RULES",
    summary: `Set ${params.bracketSection} Round ${params.round} to Bo${params.bestOf}.`,
  });

  publishTournamentEvent({
    type: "match.updated",
    tournamentSlug: params.slug,
    timestamp: now,
  });

  return getTournamentSnapshot(params.slug, params.token, params.currentUser);
}

export async function deleteMatchNodeAction(params: {
  slug: string;
  token: string | null;
  userId?: string | null;
  currentUser?: PublicUser | null;
  matchId: string;
  forceCascade?: boolean;
}) {
  const t = await requireAdminTournament(params.slug, params.token, params.userId);
  const db = getDb();
  const now = new Date().toISOString();

  const allMatches = await db
    .select()
    .from(matches)
    .where(eq(matches.tournamentId, t.id));
  const target = allMatches.find((m) => m.id === params.matchId);
  if (!target) {
    throw new ServiceError("Match not found.", 404);
  }

  const res = deleteMatchNode({
    matches: allMatches,
    matchId: params.matchId,
    forceCascade: params.forceCascade,
    now,
  });

  await persistEngineMatches(res.changedMatchIds, res.matches);
  await db.delete(matches).where(eq(matches.id, res.deletedId));

  await addAuditLog({
    tournamentId: t.id,
    action: "DELETE_MATCH_NODE",
    summary: `Deleted match node "${target.code}".`,
  });

  publishTournamentEvent({
    type: "bracket.generated",
    tournamentSlug: params.slug,
    timestamp: now,
  });

  return getTournamentSnapshot(params.slug, params.token, params.currentUser);
}

export async function generateNextSwissRoundAction(
  slug: string,
  token: string | null,
  userId?: string | null,
  currentUser?: PublicUser | null,
) {
  const t = await requireAdminTournament(slug, token, userId);
  const db = getDb();
  const now = new Date().toISOString();

  const [stage] = await db
    .select()
    .from(stages)
    .where(eq(stages.tournamentId, t.id));
  if (!stage) {
    throw new ServiceError("Generate Round 1 first.", 400);
  }

  const teamRows = await db
    .select()
    .from(teams)
    .where(eq(teams.tournamentId, t.id))
    .orderBy(asc(teams.seed));

  const existingMatches = await db
    .select()
    .from(matches)
    .where(eq(matches.tournamentId, t.id));

  const incomplete = existingMatches.filter(
    (m) => m.status !== "completed" && m.status !== "bye",
  );
  if (incomplete.length > 0) {
    throw new ServiceError(
      `Finish or resolve ${incomplete.length} active match(es) before pairing the next Swiss round.`,
      400,
    );
  }

  const nextMatches = generateNextSwissRound({
    tournamentId: t.id,
    stageId: stage.id,
    teams: teamRows,
    existingMatches,
    bestOf: t.defaultBestOf,
    now,
  });

  for (const m of nextMatches) {
    await db.insert(matches).values(m);
  }

  await addAuditLog({
    tournamentId: t.id,
    action: "SWISS_NEXT_ROUND",
    summary: `Paired Swiss Round ${nextMatches[0]?.round ?? "?"} (${nextMatches.length} matches).`,
  });

  publishTournamentEvent({
    type: "bracket.generated",
    tournamentSlug: slug,
    timestamp: now,
  });

  return getTournamentSnapshot(slug, token, currentUser);
}

export async function addCustomMatchAction(params: {
  slug: string;
  token: string | null;
  userId?: string | null;
  currentUser?: PublicUser | null;
  code: string;
  round: number;
  bracketSection: BracketSection;
  bestOf: number;
}) {
  const t = await requireAdminTournament(params.slug, params.token, params.userId);
  const db = getDb();
  const now = new Date().toISOString();

  const stageRows = await db
    .select()
    .from(stages)
    .where(eq(stages.tournamentId, t.id))
    .orderBy(desc(stages.stageOrder));
  let stage = stageRows[0];
  if (!stage) {
    stage = {
      id: newId(),
      tournamentId: t.id,
      name: "Custom Stage",
      stageOrder: 1,
      formatType: "custom",
      configJson: "{}",
    };
    await db.insert(stages).values(stage);
  }

  const existingInRound = await db
    .select()
    .from(matches)
    .where(eq(matches.tournamentId, t.id));

  const position =
    existingInRound.filter((m) => m.round === params.round).length + 1;

  const newMatchId = newId();
  await db.insert(matches).values({
    id: newMatchId,
    tournamentId: t.id,
    stageId: stage.id,
    code: params.code.trim(),
    bracketSection: params.bracketSection,
    round: params.round,
    position,
    bestOf: params.bestOf,
    ruleOverride: null,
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
    updatedAt: now,
  });

  await addAuditLog({
    tournamentId: t.id,
    action: "ADD_CUSTOM_MATCH",
    summary: `Added custom match node "${params.code.trim()}" (Round ${params.round}, Bo${params.bestOf}).`,
  });

  publishTournamentEvent({
    type: "bracket.generated",
    tournamentSlug: params.slug,
    timestamp: now,
  });

  return getTournamentSnapshot(params.slug, params.token, params.currentUser);
}

async function persistEngineMatches(
  changedIds: string[],
  updatedMatches: EngineMatch[],
) {
  const db = getDb();
  const byId = new Map(updatedMatches.map((m) => [m.id, m]));
  for (const id of changedIds) {
    const m = byId.get(id);
    if (!m) continue;
    await db
      .update(matches)
      .set({
        sideATeamId: m.sideATeamId,
        sideBTeamId: m.sideBTeamId,
        sideAScore: m.sideAScore,
        sideBScore: m.sideBScore,
        winnerTeamId: m.winnerTeamId,
        loserTeamId: m.loserTeamId,
        status: m.status,
        isBye: m.isBye,
        winnerNextMatchId: m.winnerNextMatchId,
        winnerNextSlot: m.winnerNextSlot,
        loserNextMatchId: m.loserNextMatchId,
        loserNextSlot: m.loserNextSlot,
        updatedAt: m.updatedAt,
      })
      .where(eq(matches.id, m.id));
  }
}

export async function mutateMatchAction(params: {
  slug: string;
  token: string | null;
  userId?: string | null;
  currentUser?: PublicUser | null;
  matchId: string;
  payload:
    | {
        action: "update_score";
        sideAScore: number;
        sideBScore: number;
        status?: MatchStatus;
        overrideWinnerSide?: SlotSide | null;
        forceCascade?: boolean;
        games?: Array<{
          gameNumber: number;
          mapOrMode?: string;
          sideAPoints: number;
          sideBPoints: number;
          winnerSide: "A" | "B" | "draw" | null;
          notes?: string;
        }>;
      }
    | {
        action: "update_rules";
        bestOf: number;
        ruleOverride: string | null;
        code?: string;
        scheduledAt?: string | null;
      }
    | {
        action: "reroute";
        branch: "winner" | "loser";
        nextMatchId: string | null;
        nextSlot: SlotSide | null;
        forceCascade?: boolean;
      }
    | {
        action: "assign_slot";
        slot: SlotSide;
        teamId: string | null;
      }
    | {
        action: "swap_sides";
      }
    | {
        action: "reset_match";
        forceCascade?: boolean;
      };
}) {
  const t = await requireAdminTournament(params.slug, params.token, params.userId);
  const db = getDb();
  const now = new Date().toISOString();

  const allMatches = await db
    .select()
    .from(matches)
    .where(eq(matches.tournamentId, t.id));
  const target = allMatches.find((m) => m.id === params.matchId);
  if (!target) {
    throw new ServiceError("Match not found.", 404);
  }

  const { payload } = params;

  if (payload.action === "update_score") {
    let sideAScore = payload.sideAScore;
    let sideBScore = payload.sideBScore;

    if (payload.games && payload.games.length > 0) {
      sideAScore = payload.games.filter((g) => g.winnerSide === "A").length;
      sideBScore = payload.games.filter((g) => g.winnerSide === "B").length;
    }

    const res = applyMatchUpdate({
      matches: allMatches,
      matchId: target.id,
      sideAScore,
      sideBScore,
      status: payload.status,
      overrideWinnerSide: payload.overrideWinnerSide,
      forceCascade: payload.forceCascade,
      now,
    });

    if (!res.ok) {
      throw new ServiceError(
        "Downstream matches have already started and would be reset by this score change.",
        409,
        res.conflicts,
      );
    }

    await persistEngineMatches(res.changedMatchIds, res.matches);

    if (payload.games) {
      await db.delete(matchGames).where(eq(matchGames.matchId, target.id));
      for (const g of payload.games) {
        await db.insert(matchGames).values({
          id: newId(),
          matchId: target.id,
          gameNumber: g.gameNumber,
          mapOrMode: g.mapOrMode ?? "",
          sideAPoints: g.sideAPoints,
          sideBPoints: g.sideBPoints,
          winnerSide: g.winnerSide,
          notes: g.notes ?? "",
        });
      }
    }

    // Clear disputed reports once admin updates or resolves score
    const updatedTarget = res.matches.find((m) => m.id === target.id);
    if (updatedTarget && updatedTarget.status === "completed") {
      await db.delete(matchReports).where(eq(matchReports.matchId, target.id));
    }

    await addAuditLog({
      tournamentId: t.id,
      action: payload.overrideWinnerSide ? "OVERRIDE_WINNER" : "UPDATE_SCORE",
      summary: `${target.code}: updated score to ${sideAScore}-${sideBScore}${payload.overrideWinnerSide ? ` (winner override: Side ${payload.overrideWinnerSide})` : ""}.`,
      payload: {
        matchCode: target.code,
        sideAScore,
        sideBScore,
        forceCascade: Boolean(payload.forceCascade),
      },
    });
  } else if (payload.action === "update_rules") {
    await db
      .update(matches)
      .set({
        bestOf: payload.bestOf,
        ruleOverride: payload.ruleOverride,
        ...(payload.code ? { code: payload.code.trim() } : {}),
        ...(payload.scheduledAt !== undefined
          ? { scheduledAt: payload.scheduledAt }
          : {}),
        updatedAt: now,
      })
      .where(eq(matches.id, target.id));

    await addAuditLog({
      tournamentId: t.id,
      action: "UPDATE_MATCH_RULES",
      summary: `${target.code}: set Bo${payload.bestOf}${payload.ruleOverride ? ` — "${payload.ruleOverride}"` : ""}.`,
    });
  } else if (payload.action === "reroute") {
    const res = rerouteMatchTarget({
      matches: allMatches,
      matchId: target.id,
      branch: payload.branch,
      nextMatchId: payload.nextMatchId,
      nextSlot: payload.nextSlot,
      forceCascade: payload.forceCascade,
      now,
    });

    if (!res.ok) {
      throw new ServiceError(
        "Changing this route affects downstream matches that have already started.",
        409,
        res.conflicts,
      );
    }

    await persistEngineMatches(res.changedMatchIds, res.matches);
    const destMatch = allMatches.find((m) => m.id === payload.nextMatchId);
    await addAuditLog({
      tournamentId: t.id,
      action: "REROUTE_MATCH",
      summary: `${target.code}: routed ${payload.branch} -> ${destMatch ? `${destMatch.code} Slot ${payload.nextSlot}` : "None"}.`,
    });
  } else if (payload.action === "assign_slot") {
    const updated = assignOrSwapMatchSlot({
      matches: allMatches,
      matchId: target.id,
      slot: payload.slot,
      teamId: payload.teamId,
      now,
    });
    await persistEngineMatches(
      updated.map((m) => m.id),
      updated,
    );
    await addAuditLog({
      tournamentId: t.id,
      action: "ASSIGN_SLOT",
      summary: `${target.code}: manually updated Slot ${payload.slot}.`,
    });
  } else if (payload.action === "swap_sides") {
    const updated = swapMatchSides({
      matches: allMatches,
      matchId: target.id,
      now,
    });
    await persistEngineMatches([target.id], updated);
    await addAuditLog({
      tournamentId: t.id,
      action: "SWAP_SLOTS",
      summary: `${target.code}: swapped Side A <-> Side B.`,
    });
  } else if (payload.action === "reset_match") {
    const res = applyMatchUpdate({
      matches: allMatches,
      matchId: target.id,
      sideAScore: 0,
      sideBScore: 0,
      status: target.sideATeamId && target.sideBTeamId ? "ready" : "pending",
      overrideWinnerSide: null,
      forceCascade: payload.forceCascade,
      now,
    });

    if (!res.ok) {
      throw new ServiceError(
        "Resetting this match affects downstream matches that have already started.",
        409,
        res.conflicts,
      );
    }

    await persistEngineMatches(res.changedMatchIds, res.matches);
    await db.delete(matchGames).where(eq(matchGames.matchId, target.id));
    await db.delete(matchReports).where(eq(matchReports.matchId, target.id));

    await addAuditLog({
      tournamentId: t.id,
      action: "RESET_MATCH",
      summary: `${target.code}: reset match scores and outcome.`,
    });
  }

  publishTournamentEvent({
    type: "match.updated",
    tournamentSlug: params.slug,
    timestamp: now,
    detail: { matchId: target.id },
  });

  return getTournamentSnapshot(params.slug, params.token, params.currentUser);
}

export async function submitCaptainMatchReport(params: {
  slug: string;
  matchId: string;
  user: PublicUser;
  sideAScore: number;
  sideBScore: number;
  proofNote?: string;
  dispute?: boolean;
}) {
  const t = await getTournamentOrThrow(params.slug);
  if (!t.allowSelfReport) {
    throw new ServiceError(
      "Captain score reporting is disabled for this tournament.",
      403,
    );
  }

  const db = getDb();
  const allMatches = await db
    .select()
    .from(matches)
    .where(eq(matches.tournamentId, t.id));
  const target = allMatches.find((m) => m.id === params.matchId);
  if (!target) {
    throw new ServiceError("Match not found.", 404);
  }
  if (target.status === "completed" || target.status === "bye" || target.status === "pending") {
    throw new ServiceError(
      `Cannot submit player report while match status is ${target.status}.`,
      400,
    );
  }

  const teamIds = [target.sideATeamId, target.sideBTeamId].filter(
    (x): x is string => Boolean(x),
  );
  if (teamIds.length < 2) {
    throw new ServiceError("Both teams must be assigned before reporting.", 400);
  }

  const matchTeams = await db
    .select()
    .from(teams)
    .where(inArray(teams.id, teamIds));
  const members = await db
    .select()
    .from(teamMembers)
    .where(inArray(teamMembers.teamId, teamIds));

  const sideA = matchTeams.find((tm) => tm.id === target.sideATeamId);
  const sideB = matchTeams.find((tm) => tm.id === target.sideBTeamId);

  const isSideA =
    sideA?.captainUserId === params.user.id ||
    members.some((m) => m.teamId === target.sideATeamId && m.userId === params.user.id);
  const isSideB =
    sideB?.captainUserId === params.user.id ||
    members.some((m) => m.teamId === target.sideBTeamId && m.userId === params.user.id);

  if (!isSideA && !isSideB) {
    throw new ServiceError(
      "Only registered captains or roster players in this match can submit score reports.",
      403,
    );
  }

  const side: SlotSide = isSideA ? "A" : "B";
  const now = new Date().toISOString();

  await db
    .delete(matchReports)
    .where(and(eq(matchReports.matchId, target.id), eq(matchReports.side, side)));

  await db.insert(matchReports).values({
    id: newId(),
    matchId: target.id,
    side,
    reportedByUserId: params.user.id,
    sideAScore: Math.max(0, params.sideAScore),
    sideBScore: Math.max(0, params.sideBScore),
    proofNote: (params.proofNote ?? "").trim(),
    disputed: Boolean(params.dispute),
    createdAt: now,
    updatedAt: now,
  });

  const reports = await db
    .select()
    .from(matchReports)
    .where(eq(matchReports.matchId, target.id));

  const reportA = reports.find((r) => r.side === "A");
  const reportB = reports.find((r) => r.side === "B");

  if (params.dispute || reportA?.disputed || reportB?.disputed) {
    await db
      .update(matches)
      .set({ status: "disputed", updatedAt: now })
      .where(eq(matches.id, target.id));

    await addAuditLog({
      tournamentId: t.id,
      action: "MATCH_DISPUTED",
      actor: params.user.username,
      summary: `${target.code}: Side ${side} flagged match as disputed.`,
    });
  } else if (reportA && reportB) {
    if (
      reportA.sideAScore === reportB.sideAScore &&
      reportA.sideBScore === reportB.sideBScore &&
      reportA.sideAScore !== reportA.sideBScore
    ) {
      const winnerSide: SlotSide =
        reportA.sideAScore > reportA.sideBScore ? "A" : "B";
      const res = applyMatchUpdate({
        matches: allMatches,
        matchId: target.id,
        sideAScore: reportA.sideAScore,
        sideBScore: reportA.sideBScore,
        status: "completed",
        overrideWinnerSide: winnerSide,
        now,
      });

      if (res.ok) {
        await persistEngineMatches(res.changedMatchIds, res.matches);
        await addAuditLog({
          tournamentId: t.id,
          action: "CAPTAIN_SCORE_CONFIRMED",
          actor: params.user.username,
          summary: `${target.code}: both sides confirmed ${reportA.sideAScore}-${reportA.sideBScore}.`,
        });
      } else {
        await db
          .update(matches)
          .set({ status: "disputed", updatedAt: now })
          .where(eq(matches.id, target.id));
      }
    } else {
      await db
        .update(matches)
        .set({ status: "disputed", updatedAt: now })
        .where(eq(matches.id, target.id));

      await addAuditLog({
        tournamentId: t.id,
        action: "MATCH_SCORE_MISMATCH",
        actor: params.user.username,
        summary: `${target.code}: conflicting reports (${reportA.sideAScore}-${reportA.sideBScore} vs ${reportB.sideAScore}-${reportB.sideBScore}).`,
      });
    }
  } else {
    if (target.status === "ready") {
      await db
        .update(matches)
        .set({ status: "live", updatedAt: now })
        .where(eq(matches.id, target.id));
    }
    await addAuditLog({
      tournamentId: t.id,
      action: "CAPTAIN_SCORE_SUBMITTED",
      actor: params.user.username,
      summary: `${target.code}: Side ${side} submitted ${params.sideAScore}-${params.sideBScore}; awaiting opponent confirmation.`,
    });
  }

  publishTournamentEvent({
    type: "match.updated",
    tournamentSlug: params.slug,
    timestamp: now,
    detail: { matchId: target.id },
  });

  return getTournamentSnapshot(params.slug, null, params.user);
}

export async function generateFfaLobbiesAction(params: {
  slug: string;
  token: string | null;
  userId?: string | null;
  currentUser?: PublicUser | null;
  teamsPerLobby: number;
  gamesCount: number;
  pointsPerKill: number;
  placementPoints?: Record<number, number>;
  stageName?: string;
}) {
  const t = await requireAdminTournament(params.slug, params.token, params.userId);
  const db = getDb();
  const now = new Date().toISOString();

  const teamRows = await db
    .select()
    .from(teams)
    .where(eq(teams.tournamentId, t.id))
    .orderBy(asc(teams.seed));

  if (teamRows.length < 2) {
    throw new ServiceError("Add at least 2 teams before creating FFA lobbies.", 400);
  }

  const buckets = snakeDistributeTeams(teamRows, params.teamsPerLobby);
  const placementPointsJson = JSON.stringify(
    params.placementPoints ?? DEFAULT_PLACEMENT_POINTS,
  );

  await db.delete(ffaLobbies).where(eq(ffaLobbies.tournamentId, t.id));
  await db.delete(matches).where(eq(matches.tournamentId, t.id));
  await db.delete(stages).where(eq(stages.tournamentId, t.id));

  const stageId = newId();
  await db.insert(stages).values({
    id: stageId,
    tournamentId: t.id,
    name: params.stageName ?? "Lobby Stage",
    stageOrder: 1,
    formatType: "ffa_lobbies",
    configJson: JSON.stringify({
      teamsPerLobby: params.teamsPerLobby,
      gamesCount: params.gamesCount,
      pointsPerKill: params.pointsPerKill,
    }),
  });

  for (let idx = 0; idx < buckets.length; idx++) {
    const lobbyId = newId();
    const label =
      buckets.length === 1
        ? "Main Lobby"
        : `Lobby ${String.fromCharCode(65 + idx)}`;

    await db.insert(ffaLobbies).values({
      id: lobbyId,
      tournamentId: t.id,
      stageId,
      name: label,
      lobbyOrder: idx + 1,
      gamesCount: params.gamesCount,
      pointsPerKill: params.pointsPerKill,
      placementPointsJson,
      status: "live",
      createdAt: now,
    });

    for (let slot = 0; slot < buckets[idx].length; slot++) {
      await db.insert(ffaLobbyTeams).values({
        id: newId(),
        lobbyId,
        teamId: buckets[idx][slot].id,
        slotNumber: slot + 1,
      });
    }
  }

  await db
    .update(tournaments)
    .set({
      formatType: "ffa_lobbies",
      status: "live",
      configLocked: true,
      updatedAt: now,
    })
    .where(eq(tournaments.id, t.id));

  await addAuditLog({
    tournamentId: t.id,
    action: "GENERATE_FFA_LOBBIES",
    summary: `Generated ${buckets.length} FFA lobby/lobbies (${params.gamesCount} games, ${params.pointsPerKill} pt/kill).`,
  });

  publishTournamentEvent({
    type: "bracket.generated",
    tournamentSlug: params.slug,
    timestamp: now,
  });

  return getTournamentSnapshot(params.slug, params.token, params.currentUser);
}

export async function upsertFfaGameScoresAction(params: {
  slug: string;
  token: string | null;
  userId?: string | null;
  currentUser?: PublicUser | null;
  lobbyId: string;
  gameNumber: number;
  entries: Array<{ teamId: string; placement: number; kills: number }>;
}) {
  const t = await requireAdminTournament(params.slug, params.token, params.userId);
  const db = getDb();
  const now = new Date().toISOString();

  const [lobby] = await db
    .select()
    .from(ffaLobbies)
    .where(eq(ffaLobbies.id, params.lobbyId));
  if (!lobby || lobby.tournamentId !== t.id) {
    throw new ServiceError("FFA lobby not found.", 404);
  }
  if (params.gameNumber < 1 || params.gameNumber > lobby.gamesCount) {
    throw new ServiceError(`Game number must be between 1 and ${lobby.gamesCount}.`, 400);
  }

  await db
    .delete(ffaGameScores)
    .where(
      and(
        eq(ffaGameScores.lobbyId, lobby.id),
        eq(ffaGameScores.gameNumber, params.gameNumber),
      ),
    );

  for (const item of params.entries) {
    await db.insert(ffaGameScores).values({
      id: newId(),
      lobbyId: lobby.id,
      teamId: item.teamId,
      gameNumber: params.gameNumber,
      placement: Math.max(0, item.placement),
      kills: Math.max(0, item.kills),
      updatedAt: now,
    });
  }

  await addAuditLog({
    tournamentId: t.id,
    action: "UPDATE_FFA_SCORES",
    summary: `${lobby.name}: saved Game ${params.gameNumber} placements and kills.`,
  });

  publishTournamentEvent({
    type: "match.updated",
    tournamentSlug: params.slug,
    timestamp: now,
  });

  return getTournamentSnapshot(params.slug, params.token, params.currentUser);
}

export async function advanceFfaTopTeamsAction(params: {
  slug: string;
  token: string | null;
  userId?: string | null;
  currentUser?: PublicUser | null;
  sourceStageId: string;
  topPerLobby: number;
  targetFormat: "ffa_lobbies" | "single_elimination" | "double_elimination";
  gamesCount?: number;
  bestOf?: number;
}) {
  const t = await requireAdminTournament(params.slug, params.token, params.userId);
  const db = getDb();
  const now = new Date().toISOString();

  const snapshotBefore = await getTournamentSnapshot(
    params.slug,
    params.token,
    params.currentUser,
  );
  const sourceLobbies = snapshotBefore.ffaLobbies.filter(
    (l) => l.stageId === params.sourceStageId,
  );
  if (sourceLobbies.length === 0) {
    throw new ServiceError("No FFA lobbies found in that stage.", 404);
  }

  const advancing: Array<FfaStandingRow> = [];
  for (const lobby of sourceLobbies) {
    advancing.push(...lobby.standings.slice(0, params.topPerLobby));
  }

  // Re-rank advancing qualifiers by overall points
  advancing.sort(
    (a, b) =>
      b.totalPoints - a.totalPoints ||
      b.placementPoints - a.placementPoints ||
      b.totalKills - a.totalKills ||
      a.seed - b.seed,
  );

  if (advancing.length < 2) {
    throw new ServiceError("At least 2 advancing teams are needed for the next stage.", 400);
  }

  const teamById = new Map(snapshotBefore.teams.map((tm) => [tm.id, tm]));
  const qualifiedTeams: EngineTeam[] = advancing.map((row, idx) => {
    const base = teamById.get(row.teamId)!;
    return {
      ...base,
      seed: idx + 1,
    };
  });

  const nextOrder =
    snapshotBefore.stages.reduce((mx, s) => Math.max(mx, s.stageOrder), 0) + 1;
  const newStageId = newId();

  if (params.targetFormat === "ffa_lobbies") {
    const gamesCount = params.gamesCount ?? sourceLobbies[0].gamesCount;
    const pointsPerKill = sourceLobbies[0].pointsPerKill;
    const placementPointsJson = sourceLobbies[0].placementPointsJson;

    await db.insert(stages).values({
      id: newStageId,
      tournamentId: t.id,
      name: `Finals Lobby (Top ${qualifiedTeams.length})`,
      stageOrder: nextOrder,
      formatType: "ffa_lobbies",
      configJson: JSON.stringify({ gamesCount, pointsPerKill }),
    });

    const finalsLobbyId = newId();
    await db.insert(ffaLobbies).values({
      id: finalsLobbyId,
      tournamentId: t.id,
      stageId: newStageId,
      name: "Finals Lobby",
      lobbyOrder: nextOrder * 10,
      gamesCount,
      pointsPerKill,
      placementPointsJson,
      status: "live",
      createdAt: now,
    });

    for (let idx = 0; idx < qualifiedTeams.length; idx++) {
      await db.insert(ffaLobbyTeams).values({
        id: newId(),
        lobbyId: finalsLobbyId,
        teamId: qualifiedTeams[idx].id,
        slotNumber: idx + 1,
      });
    }
  } else {
    const bestOf = params.bestOf ?? t.defaultBestOf;
    await db.insert(stages).values({
      id: newStageId,
      tournamentId: t.id,
      name: `Playoffs (Top ${qualifiedTeams.length})`,
      stageOrder: nextOrder,
      formatType: params.targetFormat,
      configJson: JSON.stringify({ bestOf }),
    });

    const playoffMatches = generateBracketForFormat({
      formatType: params.targetFormat,
      tournamentId: t.id,
      stageId: newStageId,
      teams: qualifiedTeams,
      bestOf,
      now,
    });
    for (const m of playoffMatches) {
      await db.insert(matches).values(m);
    }
  }

  await addAuditLog({
    tournamentId: t.id,
    action: "FFA_ADVANCE_STAGE",
    summary: `Advanced top ${qualifiedTeams.length} teams into ${params.targetFormat === "ffa_lobbies" ? "Finals Lobby" : "Playoff Bracket"}.`,
  });

  publishTournamentEvent({
    type: "bracket.generated",
    tournamentSlug: params.slug,
    timestamp: now,
  });

  return getTournamentSnapshot(params.slug, params.token, params.currentUser);
}
