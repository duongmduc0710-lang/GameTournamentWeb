import { asc, desc, eq } from "drizzle-orm";
import { ensureSchema, getDb } from "@/db";
import {
  auditLogs,
  matchGames,
  matches,
  stages,
  teamMembers,
  teams,
  tournaments,
  type BracketSection,
  type FormatType,
  type MatchGameRow,
  type MatchRow,
  type MatchStatus,
  type SlotSide,
  type TournamentStatus,
} from "@/db/schema";
import { generateAdminToken, hashAdminToken, verifyAdminToken } from "./admin-auth";
import {
  applyMatchUpdate,
  assignOrSwapMatchSlot,
  computeStandings,
  generateBracketForFormat,
  generateNextSwissRound,
  newId,
  rerouteMatchTarget,
  swapMatchSides,
  type CascadeConflict,
  type EngineMatch,
  type EngineTeam,
  type TeamStanding,
} from "./bracket-engine";
import { publishTournamentEvent } from "./events";
import type { ParsedRosterMember } from "./roster-io";
import { createTournamentSlug } from "./slug";

export interface TeamWithMembers extends EngineTeam {
  members: Array<{
    id: string;
    slotIndex: number;
    role: "starter" | "sub";
    gamerTag: string;
    contact: string;
  }>;
}

export interface MatchWithGames extends MatchRow {
  games: MatchGameRow[];
}

export interface TournamentSnapshot {
  tournament: Omit<typeof tournaments.$inferSelect, "adminTokenHash">;
  isAdmin: boolean;
  teams: TeamWithMembers[];
  stages: (typeof stages.$inferSelect)[];
  matches: MatchWithGames[];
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
) {
  const row = await getTournamentOrThrow(slug);
  if (!verifyAdminToken(token, row.adminTokenHash)) {
    throw new ServiceError("Invalid or missing admin token.", 401);
  }
  return row;
}

export async function listPublicTournaments() {
  await ensureSchema();
  const db = getDb();
  const rows = await db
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
      status: tournaments.status,
      createdAt: tournaments.createdAt,
    })
    .from(tournaments)
    .orderBy(desc(tournaments.createdAt))
    .limit(50);

  return rows;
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

  const snapshot = await getTournamentSnapshot(slug, adminToken);
  return {
    snapshot,
    adminToken,
  };
}

export async function getTournamentSnapshot(
  slug: string,
  adminToken?: string | null,
): Promise<TournamentSnapshot> {
  const t = await getTournamentOrThrow(slug);
  const db = getDb();
  const isAdmin = verifyAdminToken(adminToken, t.adminTokenHash);

  const [teamRows, stageRows, matchRows, logRows] = await Promise.all([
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
      .from(auditLogs)
      .where(eq(auditLogs.tournamentId, t.id))
      .orderBy(desc(auditLogs.createdAt))
      .limit(100),
  ]);

  const memberRows =
    teamRows.length > 0
      ? await db
          .select()
          .from(teamMembers)
          .orderBy(asc(teamMembers.slotIndex))
      : [];

  const membersByTeam = new Map<string, TeamWithMembers["members"]>();
  const teamIds = new Set(teamRows.map((tm) => tm.id));
  for (const m of memberRows) {
    if (!teamIds.has(m.teamId)) continue;
    const list = membersByTeam.get(m.teamId) ?? [];
    list.push({
      id: m.id,
      slotIndex: m.slotIndex,
      role: m.role,
      gamerTag: m.gamerTag,
      contact: m.contact,
    });
    membersByTeam.set(m.teamId, list);
  }

  const gameRows =
    matchRows.length > 0
      ? await db.select().from(matchGames).orderBy(asc(matchGames.gameNumber))
      : [];
  const matchIds = new Set(matchRows.map((m) => m.id));
  const gamesByMatch = new Map<string, MatchGameRow[]>();
  for (const g of gameRows) {
    if (!matchIds.has(g.matchId)) continue;
    const list = gamesByMatch.get(g.matchId) ?? [];
    list.push(g);
    gamesByMatch.set(g.matchId, list);
  }

  const teamsWithMembers: TeamWithMembers[] = teamRows.map((tm) => ({
    id: tm.id,
    seed: tm.seed,
    name: tm.name,
    tag: tm.tag,
    checkedIn: tm.checkedIn,
    members: membersByTeam.get(tm.id) ?? [],
  }));

  const matchesWithGames: MatchWithGames[] = matchRows.map((m) => ({
    ...m,
    games: gamesByMatch.get(m.id) ?? [],
  }));

  const standings = computeStandings(teamsWithMembers, matchRows);

  const { adminTokenHash: _hidden, ...publicTournament } = t;
  void _hidden;

  return {
    tournament: publicTournament,
    isAdmin,
    teams: teamsWithMembers,
    stages: stageRows,
    matches: matchesWithGames,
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
    status: TournamentStatus;
  }>,
) {
  const t = await requireAdminTournament(slug, token);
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
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      updatedAt: now,
    })
    .where(eq(tournaments.id, t.id));

  await addAuditLog({
    tournamentId: t.id,
    action: "UPDATE_CONFIG",
    summary: "Updated tournament settings / ruleset.",
    payload: patch as Record<string, unknown>,
  });

  publishTournamentEvent({
    type: "tournament.updated",
    tournamentSlug: slug,
    timestamp: now,
  });

  return getTournamentSnapshot(slug, token);
}

export async function replaceImportedTeams(params: {
  slug: string;
  token: string | null;
  importedTeams: Array<{
    seed: number;
    name: string;
    tag: string;
    members: ParsedRosterMember[];
  }>;
  sourceLabel: string;
  importBehavior?: "replace" | "append";
}) {
  const t = await requireAdminTournament(params.slug, params.token);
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
    let nextSeed = existingTeams.reduce((mx, tm) => Math.max(mx, tm.seed), 0) + 1;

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
          slotIndex: m.slotIndex,
          role: m.role,
          gamerTag: m.gamerTag.trim(),
          contact: "",
        });
      }
    }

    if (t.status === "setup" && existingTeams.length + params.importedTeams.length >= 2) {
      await db
        .update(tournaments)
        .set({ status: "ready", updatedAt: now })
        .where(eq(tournaments.id, t.id));
    }

    await addAuditLog({
      tournamentId: t.id,
      action: "IMPORT_TEAMS",
      summary: `Added ${params.importedTeams.length} teams from ${params.sourceLabel}.`,
      payload: { count: params.importedTeams.length, source: params.sourceLabel, behavior },
    });

    publishTournamentEvent({
      type: "teams.updated",
      tournamentSlug: params.slug,
      timestamp: now,
    });

    return getTournamentSnapshot(params.slug, params.token);
  }

  if (params.importedTeams.length > t.teamCount) {
    throw new ServiceError(
      `Cannot import ${params.importedTeams.length} teams; tournament limit is ${t.teamCount}.`,
      400,
    );
  }

  // If replacing full roster while a bracket exists, clear previous matches/stages cleanly
  await db.delete(matches).where(eq(matches.tournamentId, t.id));
  await db.delete(stages).where(eq(stages.tournamentId, t.id));
  await db.delete(teams).where(eq(teams.tournamentId, t.id));

  for (let i = 0; i < params.importedTeams.length; i++) {
    const item = params.importedTeams[i];
    const teamId = newId();
    await db.insert(teams).values({
      id: teamId,
      tournamentId: t.id,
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
    payload: { count: params.importedTeams.length, source: params.sourceLabel, behavior },
  });

  publishTournamentEvent({
    type: "teams.updated",
    tournamentSlug: params.slug,
    timestamp: now,
  });

  return getTournamentSnapshot(params.slug, params.token);
}

export async function addOrUpdateSingleTeam(params: {
  slug: string;
  token: string | null;
  teamId?: string;
  seed: number;
  name: string;
  tag: string;
  members: Array<{ slotIndex: number; role: "starter" | "sub"; gamerTag: string }>;
}) {
  const t = await requireAdminTournament(params.slug, params.token);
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
        `Tournament is full (${t.teamCount} teams max). Increase team count in settings first.`,
        400,
      );
    }

    const teamId = newId();
    await db.insert(teams).values({
      id: teamId,
      tournamentId: t.id,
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

  return getTournamentSnapshot(params.slug, params.token);
}

export async function deleteTeam(
  slug: string,
  token: string | null,
  teamId: string,
) {
  const t = await requireAdminTournament(slug, token);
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
  return getTournamentSnapshot(slug, token);
}

export async function generateBracketAction(params: {
  slug: string;
  token: string | null;
  formatType?: FormatType;
  bestOf?: number;
}) {
  const t = await requireAdminTournament(params.slug, params.token);
  const db = getDb();
  const now = new Date().toISOString();

  const teamRows = await db
    .select()
    .from(teams)
    .where(eq(teams.tournamentId, t.id))
    .orderBy(asc(teams.seed));

  if (teamRows.length < 2) {
    throw new ServiceError(
      "Import or add at least 2 teams before generating a bracket.",
      400,
    );
  }

  const formatType = params.formatType ?? t.formatType;
  const bestOf = params.bestOf ?? t.defaultBestOf;

  // Clear previous stages & matches
  await db.delete(matches).where(eq(matches.tournamentId, t.id));
  await db.delete(stages).where(eq(stages.tournamentId, t.id));

  const stageId = newId();
  await db.insert(stages).values({
    id: stageId,
    tournamentId: t.id,
    name: "Main Stage",
    stageOrder: 1,
    formatType,
    configJson: JSON.stringify({ bestOf }),
  });

  const generated = generateBracketForFormat({
    formatType,
    tournamentId: t.id,
    stageId,
    teams: teamRows,
    bestOf,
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
    payload: { formatType, matchCount: generated.length, bestOf },
  });

  publishTournamentEvent({
    type: "bracket.generated",
    tournamentSlug: params.slug,
    timestamp: now,
  });

  return getTournamentSnapshot(params.slug, params.token);
}

export async function generateNextSwissRoundAction(
  slug: string,
  token: string | null,
) {
  const t = await requireAdminTournament(slug, token);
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

  return getTournamentSnapshot(slug, token);
}

export async function addCustomMatchAction(params: {
  slug: string;
  token: string | null;
  code: string;
  round: number;
  bracketSection: BracketSection;
  bestOf: number;
}) {
  const t = await requireAdminTournament(params.slug, params.token);
  const db = getDb();
  const now = new Date().toISOString();

  let [stage] = await db
    .select()
    .from(stages)
    .where(eq(stages.tournamentId, t.id));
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

  return getTournamentSnapshot(params.slug, params.token);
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
  const t = await requireAdminTournament(params.slug, params.token);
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
    await persistEngineMatches([target.id], updated);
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

  return getTournamentSnapshot(params.slug, params.token);
}
