import crypto from "node:crypto";
import { cookies } from "next/headers";
import { desc, eq, inArray } from "drizzle-orm";
import { ensureSchema, getDb } from "@/db";
import { sessions, teamMembers, teams, tournaments, users } from "@/db/schema";
import { newId } from "./bracket-engine";

export const SESSION_COOKIE_NAME = "ob_session";
const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;

export interface PublicUser {
  id: string;
  email: string;
  username: string;
  avatarUrl: string;
  discordId: string | null;
}

export class AuthError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, "hex");
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function hashSessionToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function isDiscordOAuthEnabled(): boolean {
  return Boolean(
    process.env.DISCORD_CLIENT_ID && process.env.DISCORD_CLIENT_SECRET,
  );
}

export async function createSessionForUser(userId: string) {
  await ensureSchema();
  const db = getDb();
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

  await db.insert(sessions).values({
    id: newId(),
    userId,
    tokenHash,
    expiresAt,
    createdAt: now.toISOString(),
  });

  return { token: rawToken, expiresAt };
}

export async function getSessionUserByToken(
  rawToken: string | null | undefined,
): Promise<PublicUser | null> {
  if (!rawToken) return null;
  await ensureSchema();
  const db = getDb();
  const tokenHash = hashSessionToken(rawToken);

  const [sess] = await db
    .select()
    .from(sessions)
    .where(eq(sessions.tokenHash, tokenHash));
  if (!sess) return null;

  if (Date.parse(sess.expiresAt) <= Date.now()) {
    await db.delete(sessions).where(eq(sessions.id, sess.id));
    return null;
  }

  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      username: users.username,
      avatarUrl: users.avatarUrl,
      discordId: users.discordId,
    })
    .from(users)
    .where(eq(users.id, sess.userId));

  return user ?? null;
}

export async function getCurrentUser(): Promise<PublicUser | null> {
  try {
    const cookieStore = await cookies();
    const raw = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    return await getSessionUserByToken(raw);
  } catch {
    return null;
  }
}

export async function deleteSessionByToken(
  rawToken: string | null | undefined,
): Promise<void> {
  if (!rawToken) return;
  await ensureSchema();
  const db = getDb();
  await db
    .delete(sessions)
    .where(eq(sessions.tokenHash, hashSessionToken(rawToken)));
}

export async function registerUser(input: {
  email: string;
  username: string;
  password: string;
}): Promise<{ user: PublicUser; sessionToken: string; expiresAt: string }> {
  await ensureSchema();
  const db = getDb();
  const normalizedEmail = input.email.trim().toLowerCase();
  const cleanUsername = input.username.trim();

  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, normalizedEmail));
  if (existing) {
    throw new AuthError("An account with that email already exists.", 409);
  }

  const userId = newId();
  const now = new Date().toISOString();
  const passwordHash = hashPassword(input.password);

  await db.insert(users).values({
    id: userId,
    email: normalizedEmail,
    username: cleanUsername,
    passwordHash,
    discordId: null,
    avatarUrl: "",
    createdAt: now,
  });

  const sess = await createSessionForUser(userId);
  return {
    user: {
      id: userId,
      email: normalizedEmail,
      username: cleanUsername,
      avatarUrl: "",
      discordId: null,
    },
    sessionToken: sess.token,
    expiresAt: sess.expiresAt,
  };
}

export async function loginUser(input: {
  email: string;
  password: string;
}): Promise<{ user: PublicUser; sessionToken: string; expiresAt: string }> {
  await ensureSchema();
  const db = getDb();
  const normalizedEmail = input.email.trim().toLowerCase();

  const [row] = await db
    .select()
    .from(users)
    .where(eq(users.email, normalizedEmail));

  if (!row || !row.passwordHash || !verifyPassword(input.password, row.passwordHash)) {
    throw new AuthError("Invalid email or password.", 401);
  }

  const sess = await createSessionForUser(row.id);
  return {
    user: {
      id: row.id,
      email: row.email,
      username: row.username,
      avatarUrl: row.avatarUrl,
      discordId: row.discordId,
    },
    sessionToken: sess.token,
    expiresAt: sess.expiresAt,
  };
}

export async function upsertDiscordUser(input: {
  discordId: string;
  email: string;
  username: string;
  avatarUrl: string;
}): Promise<{ user: PublicUser; sessionToken: string; expiresAt: string }> {
  await ensureSchema();
  const db = getDb();
  const normalizedEmail = input.email.trim().toLowerCase();

  let [userRow] = await db
    .select()
    .from(users)
    .where(eq(users.discordId, input.discordId));

  if (!userRow) {
    [userRow] = await db
      .select()
      .from(users)
      .where(eq(users.email, normalizedEmail));
  }

  let userId: string;
  if (userRow) {
    userId = userRow.id;
    await db
      .update(users)
      .set({
        discordId: input.discordId,
        username: userRow.username || input.username,
        avatarUrl: input.avatarUrl || userRow.avatarUrl,
      })
      .where(eq(users.id, userId));
  } else {
    userId = newId();
    await db.insert(users).values({
      id: userId,
      email: normalizedEmail,
      username: input.username,
      passwordHash: null,
      discordId: input.discordId,
      avatarUrl: input.avatarUrl,
      createdAt: new Date().toISOString(),
    });
  }

  const [updated] = await db.select().from(users).where(eq(users.id, userId));
  const sess = await createSessionForUser(userId);
  return {
    user: {
      id: updated.id,
      email: updated.email,
      username: updated.username,
      avatarUrl: updated.avatarUrl,
      discordId: updated.discordId,
    },
    sessionToken: sess.token,
    expiresAt: sess.expiresAt,
  };
}

export async function getUserDashboard(userId: string) {
  await ensureSchema();
  const db = getDb();

  const hosted = await db
    .select({
      id: tournaments.id,
      slug: tournaments.slug,
      title: tournaments.title,
      gameTitle: tournaments.gameTitle,
      teamCount: tournaments.teamCount,
      playersPerTeam: tournaments.playersPerTeam,
      formatType: tournaments.formatType,
      status: tournaments.status,
      createdAt: tournaments.createdAt,
    })
    .from(tournaments)
    .where(eq(tournaments.ownerUserId, userId))
    .orderBy(desc(tournaments.createdAt));

  const captainTeams = await db
    .select()
    .from(teams)
    .where(eq(teams.captainUserId, userId));

  const memberRows = await db
    .select()
    .from(teamMembers)
    .where(eq(teamMembers.userId, userId));

  const memberTeamIds = memberRows.map((m) => m.teamId);
  const extraTeams =
    memberTeamIds.length > 0
      ? await db.select().from(teams).where(inArray(teams.id, memberTeamIds))
      : [];

  const allUserTeams = new Map<string, typeof teams.$inferSelect>();
  for (const tm of [...captainTeams, ...extraTeams]) {
    allUserTeams.set(tm.id, tm);
  }

  const joinedTournamentIds = [
    ...new Set([...allUserTeams.values()].map((t) => t.tournamentId)),
  ];

  const joinedTournaments =
    joinedTournamentIds.length > 0
      ? await db
          .select({
            id: tournaments.id,
            slug: tournaments.slug,
            title: tournaments.title,
            gameTitle: tournaments.gameTitle,
            teamCount: tournaments.teamCount,
            playersPerTeam: tournaments.playersPerTeam,
            formatType: tournaments.formatType,
            status: tournaments.status,
            createdAt: tournaments.createdAt,
          })
          .from(tournaments)
          .where(inArray(tournaments.id, joinedTournamentIds))
          .orderBy(desc(tournaments.createdAt))
      : [];

  const joined = joinedTournaments.map((tr) => {
    const userTeam = [...allUserTeams.values()].find(
      (tm) => tm.tournamentId === tr.id,
    );
    return {
      tournament: tr,
      team: userTeam
        ? {
            id: userTeam.id,
            name: userTeam.name,
            tag: userTeam.tag,
            seed: userTeam.seed,
            isCaptain: userTeam.captainUserId === userId,
            checkedIn: userTeam.checkedIn,
          }
        : null,
    };
  });

  return { hosted, joined };
}
