import { createClient, type Client } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import * as schema from "./schema";

type GlobalDb = typeof globalThis & {
  __tourneyClient?: Client;
  __tourneyDb?: LibSQLDatabase<typeof schema>;
  __tourneySchemaReady?: Promise<void>;
};

const g = globalThis as GlobalDb;

function getDbUrl(): string {
  return process.env.DATABASE_URL ?? "file:./local.db";
}

export function getClient(): Client {
  if (!g.__tourneyClient) {
    g.__tourneyClient = createClient({
      url: getDbUrl(),
      authToken: process.env.DATABASE_AUTH_TOKEN,
    });
  }
  return g.__tourneyClient;
}

export function getDb(): LibSQLDatabase<typeof schema> {
  if (!g.__tourneyDb) {
    g.__tourneyDb = drizzle(getClient(), { schema });
  }
  return g.__tourneyDb;
}

const SCHEMA_SQL = [
  `PRAGMA foreign_keys = ON;`,
  `CREATE TABLE IF NOT EXISTS tournaments (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    admin_token_hash TEXT NOT NULL,
    title TEXT NOT NULL,
    game_title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    team_count INTEGER NOT NULL,
    players_per_team INTEGER NOT NULL,
    subs_per_team INTEGER NOT NULL DEFAULT 0,
    default_best_of INTEGER NOT NULL DEFAULT 3,
    format_type TEXT NOT NULL,
    timezone TEXT NOT NULL DEFAULT 'UTC',
    starts_at TEXT,
    rules_text TEXT NOT NULL DEFAULT '',
    config_locked INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'setup',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS teams (
    id TEXT PRIMARY KEY,
    tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    seed INTEGER NOT NULL,
    name TEXT NOT NULL,
    tag TEXT NOT NULL DEFAULT '',
    checked_in INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS team_members (
    id TEXT PRIMARY KEY,
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    slot_index INTEGER NOT NULL,
    role TEXT NOT NULL DEFAULT 'starter',
    gamer_tag TEXT NOT NULL,
    contact TEXT NOT NULL DEFAULT ''
  );`,
  `CREATE TABLE IF NOT EXISTS stages (
    id TEXT PRIMARY KEY,
    tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    stage_order INTEGER NOT NULL DEFAULT 1,
    format_type TEXT NOT NULL,
    config_json TEXT NOT NULL DEFAULT '{}'
  );`,
  `CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY,
    tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    stage_id TEXT NOT NULL REFERENCES stages(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    bracket_section TEXT NOT NULL DEFAULT 'winners',
    round INTEGER NOT NULL,
    position INTEGER NOT NULL,
    best_of INTEGER NOT NULL DEFAULT 3,
    rule_override TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    side_a_team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
    side_b_team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
    side_a_score INTEGER NOT NULL DEFAULT 0,
    side_b_score INTEGER NOT NULL DEFAULT 0,
    winner_team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
    loser_team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
    is_bye INTEGER NOT NULL DEFAULT 0,
    winner_next_match_id TEXT,
    winner_next_slot TEXT,
    loser_next_match_id TEXT,
    loser_next_slot TEXT,
    scheduled_at TEXT,
    updated_at TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS match_games (
    id TEXT PRIMARY KEY,
    match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    game_number INTEGER NOT NULL,
    map_or_mode TEXT NOT NULL DEFAULT '',
    side_a_points INTEGER NOT NULL DEFAULT 0,
    side_b_points INTEGER NOT NULL DEFAULT 0,
    winner_side TEXT,
    notes TEXT NOT NULL DEFAULT ''
  );`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    action TEXT NOT NULL,
    actor TEXT NOT NULL DEFAULT 'Admin',
    summary TEXT NOT NULL,
    payload_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );`,
];

export async function ensureSchema(): Promise<void> {
  if (!g.__tourneySchemaReady) {
    g.__tourneySchemaReady = (async () => {
      const client = getClient();
      for (const stmt of SCHEMA_SQL) {
        await client.execute(stmt);
      }
    })();
  }
  return g.__tourneySchemaReady;
}
