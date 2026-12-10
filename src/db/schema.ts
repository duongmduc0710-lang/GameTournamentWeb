import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const FORMAT_TYPES = [
  "single_elimination",
  "double_elimination",
  "round_robin",
  "swiss",
  "custom",
  "ffa_lobbies",
] as const;
export type FormatType = (typeof FORMAT_TYPES)[number];

export const TOURNAMENT_STATUSES = [
  "setup",
  "ready",
  "live",
  "completed",
] as const;
export type TournamentStatus = (typeof TOURNAMENT_STATUSES)[number];

export const MATCH_STATUSES = [
  "pending",
  "ready",
  "live",
  "disputed",
  "completed",
  "bye",
] as const;
export type MatchStatus = (typeof MATCH_STATUSES)[number];

export const BRACKET_SECTIONS = [
  "winners",
  "losers",
  "grand_final",
  "group",
  "swiss",
  "custom",
] as const;
export type BracketSection = (typeof BRACKET_SECTIONS)[number];

export type SlotSide = "A" | "B";

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  username: text("username").notNull(),
  passwordHash: text("password_hash"),
  discordId: text("discord_id").unique(),
  avatarUrl: text("avatar_url").notNull().default(""),
  createdAt: text("created_at").notNull(),
});

export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: text("expires_at").notNull(),
  createdAt: text("created_at").notNull(),
});

export const tournaments = sqliteTable("tournaments", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  adminTokenHash: text("admin_token_hash").notNull(),
  ownerUserId: text("owner_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  title: text("title").notNull(),
  gameTitle: text("game_title").notNull(),
  description: text("description").notNull().default(""),
  teamCount: integer("team_count").notNull(),
  playersPerTeam: integer("players_per_team").notNull(),
  subsPerTeam: integer("subs_per_team").notNull().default(0),
  defaultBestOf: integer("default_best_of").notNull().default(3),
  formatType: text("format_type").$type<FormatType>().notNull(),
  timezone: text("timezone").notNull().default("UTC"),
  startsAt: text("starts_at"),
  rulesText: text("rules_text").notNull().default(""),
  configLocked: integer("config_locked", { mode: "boolean" })
    .notNull()
    .default(false),
  registrationOpen: integer("registration_open", { mode: "boolean" })
    .notNull()
    .default(true),
  checkInOpen: integer("check_in_open", { mode: "boolean" })
    .notNull()
    .default(false),
  allowSelfReport: integer("allow_self_report", { mode: "boolean" })
    .notNull()
    .default(true),
  status: text("status").$type<TournamentStatus>().notNull().default("setup"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const teams = sqliteTable("teams", {
  id: text("id").primaryKey(),
  tournamentId: text("tournament_id")
    .notNull()
    .references(() => tournaments.id, { onDelete: "cascade" }),
  captainUserId: text("captain_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  inviteCode: text("invite_code"),
  seed: integer("seed").notNull(),
  name: text("name").notNull(),
  tag: text("tag").notNull().default(""),
  checkedIn: integer("checked_in", { mode: "boolean" })
    .notNull()
    .default(true),
  createdAt: text("created_at").notNull(),
});

export const teamMembers = sqliteTable("team_members", {
  id: text("id").primaryKey(),
  teamId: text("team_id")
    .notNull()
    .references(() => teams.id, { onDelete: "cascade" }),
  userId: text("user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  slotIndex: integer("slot_index").notNull(),
  role: text("role").$type<"starter" | "sub">().notNull().default("starter"),
  gamerTag: text("gamer_tag").notNull(),
  contact: text("contact").notNull().default(""),
});

export const stages = sqliteTable("stages", {
  id: text("id").primaryKey(),
  tournamentId: text("tournament_id")
    .notNull()
    .references(() => tournaments.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  stageOrder: integer("stage_order").notNull().default(1),
  formatType: text("format_type").$type<FormatType>().notNull(),
  configJson: text("config_json").notNull().default("{}"),
});

export const matches = sqliteTable("matches", {
  id: text("id").primaryKey(),
  tournamentId: text("tournament_id")
    .notNull()
    .references(() => tournaments.id, { onDelete: "cascade" }),
  stageId: text("stage_id")
    .notNull()
    .references(() => stages.id, { onDelete: "cascade" }),
  code: text("code").notNull(),
  bracketSection: text("bracket_section")
    .$type<BracketSection>()
    .notNull()
    .default("winners"),
  round: integer("round").notNull(),
  position: integer("position").notNull(),
  bestOf: integer("best_of").notNull().default(3),
  ruleOverride: text("rule_override"),
  status: text("status").$type<MatchStatus>().notNull().default("pending"),
  sideATeamId: text("side_a_team_id").references(() => teams.id, {
    onDelete: "set null",
  }),
  sideBTeamId: text("side_b_team_id").references(() => teams.id, {
    onDelete: "set null",
  }),
  sideAScore: integer("side_a_score").notNull().default(0),
  sideBScore: integer("side_b_score").notNull().default(0),
  winnerTeamId: text("winner_team_id").references(() => teams.id, {
    onDelete: "set null",
  }),
  loserTeamId: text("loser_team_id").references(() => teams.id, {
    onDelete: "set null",
  }),
  isBye: integer("is_bye", { mode: "boolean" }).notNull().default(false),
  winnerNextMatchId: text("winner_next_match_id"),
  winnerNextSlot: text("winner_next_slot").$type<SlotSide | null>(),
  loserNextMatchId: text("loser_next_match_id"),
  loserNextSlot: text("loser_next_slot").$type<SlotSide | null>(),
  scheduledAt: text("scheduled_at"),
  updatedAt: text("updated_at").notNull(),
});

export const matchGames = sqliteTable("match_games", {
  id: text("id").primaryKey(),
  matchId: text("match_id")
    .notNull()
    .references(() => matches.id, { onDelete: "cascade" }),
  gameNumber: integer("game_number").notNull(),
  mapOrMode: text("map_or_mode").notNull().default(""),
  sideAPoints: integer("side_a_points").notNull().default(0),
  sideBPoints: integer("side_b_points").notNull().default(0),
  winnerSide: text("winner_side").$type<"A" | "B" | "draw" | null>(),
  notes: text("notes").notNull().default(""),
});

export const matchReports = sqliteTable("match_reports", {
  id: text("id").primaryKey(),
  matchId: text("match_id")
    .notNull()
    .references(() => matches.id, { onDelete: "cascade" }),
  side: text("side").$type<SlotSide>().notNull(),
  reportedByUserId: text("reported_by_user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  sideAScore: integer("side_a_score").notNull(),
  sideBScore: integer("side_b_score").notNull(),
  proofNote: text("proof_note").notNull().default(""),
  disputed: integer("disputed", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const ffaLobbies = sqliteTable("ffa_lobbies", {
  id: text("id").primaryKey(),
  tournamentId: text("tournament_id")
    .notNull()
    .references(() => tournaments.id, { onDelete: "cascade" }),
  stageId: text("stage_id")
    .notNull()
    .references(() => stages.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  lobbyOrder: integer("lobby_order").notNull().default(1),
  gamesCount: integer("games_count").notNull().default(4),
  pointsPerKill: integer("points_per_kill").notNull().default(1),
  placementPointsJson: text("placement_points_json").notNull().default("{}"),
  status: text("status")
    .$type<"pending" | "live" | "completed">()
    .notNull()
    .default("live"),
  createdAt: text("created_at").notNull(),
});

export const ffaLobbyTeams = sqliteTable("ffa_lobby_teams", {
  id: text("id").primaryKey(),
  lobbyId: text("lobby_id")
    .notNull()
    .references(() => ffaLobbies.id, { onDelete: "cascade" }),
  teamId: text("team_id")
    .notNull()
    .references(() => teams.id, { onDelete: "cascade" }),
  slotNumber: integer("slot_number").notNull(),
});

export const ffaGameScores = sqliteTable("ffa_game_scores", {
  id: text("id").primaryKey(),
  lobbyId: text("lobby_id")
    .notNull()
    .references(() => ffaLobbies.id, { onDelete: "cascade" }),
  teamId: text("team_id")
    .notNull()
    .references(() => teams.id, { onDelete: "cascade" }),
  gameNumber: integer("game_number").notNull(),
  placement: integer("placement").notNull().default(0),
  kills: integer("kills").notNull().default(0),
  updatedAt: text("updated_at").notNull(),
});

export const auditLogs = sqliteTable("audit_logs", {
  id: text("id").primaryKey(),
  tournamentId: text("tournament_id")
    .notNull()
    .references(() => tournaments.id, { onDelete: "cascade" }),
  action: text("action").notNull(),
  actor: text("actor").notNull().default("Admin"),
  summary: text("summary").notNull(),
  payloadJson: text("payload_json").notNull().default("{}"),
  createdAt: text("created_at").notNull(),
});

export type UserRow = typeof users.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type TournamentRow = typeof tournaments.$inferSelect;
export type TeamRow = typeof teams.$inferSelect;
export type TeamMemberRow = typeof teamMembers.$inferSelect;
export type StageRow = typeof stages.$inferSelect;
export type MatchRow = typeof matches.$inferSelect;
export type MatchGameRow = typeof matchGames.$inferSelect;
export type MatchReportRow = typeof matchReports.$inferSelect;
export type FfaLobbyRow = typeof ffaLobbies.$inferSelect;
export type FfaLobbyTeamRow = typeof ffaLobbyTeams.$inferSelect;
export type FfaGameScoreRow = typeof ffaGameScores.$inferSelect;
export type AuditLogRow = typeof auditLogs.$inferSelect;
