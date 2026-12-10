"use client";

import { useState } from "react";
import { ArrowUpRight, Play, Save } from "lucide-react";
import type { FfaLobbyView, TournamentSnapshot } from "@/lib/tournament-service";

interface FfaLobbyBoardProps {
  snapshot: TournamentSnapshot;
  adminToken: string | null;
  isAdmin: boolean;
  onUpdated: (snapshot: TournamentSnapshot) => void;
}

const DEFAULT_PLACEMENT_TEXT = "12, 9, 7, 5, 4, 3, 3, 2, 2, 1, 1, 1";

function parsePlacementList(raw: string): Record<number, number> {
  const out: Record<number, number> = {};
  const parts = raw
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n >= 0);
  parts.forEach((pts, idx) => {
    out[idx + 1] = Math.floor(pts);
  });
  return out;
}

export function FfaLobbyBoard({
  snapshot,
  adminToken,
  isAdmin,
  onUpdated,
}: FfaLobbyBoardProps) {
  const { tournament, ffaLobbies, stages } = snapshot;

  const [selectedLobbyId, setSelectedLobbyId] = useState<string>(
    ffaLobbies[0]?.id ?? "",
  );
  const [selectedGame, setSelectedGame] = useState(1);

  // Generator controls
  const [teamsPerLobby, setTeamsPerLobby] = useState(
    Math.min(20, Math.max(4, snapshot.teams.length || 16)),
  );
  const [gamesCount, setGamesCount] = useState(4);
  const [pointsPerKill, setPointsPerKill] = useState(1);
  const [placementText, setPlacementText] = useState(DEFAULT_PLACEMENT_TEXT);

  // Score edits keyed by `${lobbyId}:${game}:${teamId}`
  const [draftScores, setDraftScores] = useState<
    Record<string, { placement: number; kills: number }>
  >({});

  // Advancement controls
  const [topPerLobby, setTopPerLobby] = useState(4);
  const [advanceFormat, setAdvanceFormat] = useState<
    "ffa_lobbies" | "single_elimination" | "double_elimination"
  >("ffa_lobbies");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const activeLobby: FfaLobbyView | undefined =
    ffaLobbies.find((l) => l.id === selectedLobbyId) ?? ffaLobbies[0];

  const activeGame = activeLobby
    ? Math.min(Math.max(1, selectedGame), activeLobby.gamesCount)
    : 1;

  function getDraftValue(
    lobbyId: string,
    gameNumber: number,
    teamId: string,
    fallbackPlace: number,
    fallbackKills: number,
  ) {
    const key = `${lobbyId}:${gameNumber}:${teamId}`;
    return draftScores[key] ?? { placement: fallbackPlace, kills: fallbackKills };
  }

  function setDraftField(
    lobbyId: string,
    gameNumber: number,
    teamId: string,
    field: "placement" | "kills",
    value: number,
    fallbackPlace: number,
    fallbackKills: number,
  ) {
    const key = `${lobbyId}:${gameNumber}:${teamId}`;
    const prev = draftScores[key] ?? {
      placement: fallbackPlace,
      kills: fallbackKills,
    };
    setDraftScores((curr) => ({
      ...curr,
      [key]: { ...prev, [field]: Math.max(0, value) },
    }));
  }

  async function handleGenerateLobbies(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/tournaments/${tournament.slug}/ffa`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(adminToken ? { "x-admin-token": adminToken } : {}),
        },
        body: JSON.stringify({
          action: "generate",
          teamsPerLobby,
          gamesCount,
          pointsPerKill,
          placementPoints: parsePlacementList(placementText),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to create FFA lobbies.");
        return;
      }
      const next = data as TournamentSnapshot;
      setSelectedLobbyId(next.ffaLobbies[0]?.id ?? "");
      setSelectedGame(1);
      setDraftScores({});
      setNotice("Generated FFA lobbies.");
      onUpdated(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveGameScores() {
    if (!activeLobby) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const entries = activeLobby.standings.map((row) => {
        const gameRow = row.games.find((g) => g.gameNumber === activeGame);
        const draft = getDraftValue(
          activeLobby.id,
          activeGame,
          row.teamId,
          gameRow?.placement ?? 0,
          gameRow?.kills ?? 0,
        );
        return {
          teamId: row.teamId,
          placement: draft.placement,
          kills: draft.kills,
        };
      });

      const res = await fetch(`/api/tournaments/${tournament.slug}/ffa`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(adminToken ? { "x-admin-token": adminToken } : {}),
        },
        body: JSON.stringify({
          action: "save_scores",
          lobbyId: activeLobby.id,
          gameNumber: activeGame,
          entries,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to save scores.");
        return;
      }
      setNotice(`Saved ${activeLobby.name} Game ${activeGame} scores.`);
      onUpdated(data as TournamentSnapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAdvanceStage() {
    if (!activeLobby) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/tournaments/${tournament.slug}/ffa`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(adminToken ? { "x-admin-token": adminToken } : {}),
        },
        body: JSON.stringify({
          action: "advance",
          sourceStageId: activeLobby.stageId,
          topPerLobby,
          targetFormat: advanceFormat,
          gamesCount: activeLobby.gamesCount,
          bestOf: tournament.defaultBestOf,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to advance teams.");
        return;
      }
      const next = data as TournamentSnapshot;
      setNotice("Advanced top teams into next stage.");
      if (next.ffaLobbies.length > ffaLobbies.length) {
        setSelectedLobbyId(next.ffaLobbies[next.ffaLobbies.length - 1].id);
      }
      onUpdated(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setBusy(false);
    }
  }

  const stageMap = new Map(stages.map((s) => [s.id, s]));

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded border border-danger/50 bg-danger-soft p-3 text-xs text-arena-ink">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded border border-live/50 bg-live-soft p-3 text-xs text-arena-ink">
          {notice}
        </div>
      )}

      {isAdmin && (
        <form
          onSubmit={handleGenerateLobbies}
          className="space-y-3 rounded border border-arena-rule bg-arena-panel p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-arena-rule pb-2.5">
            <div>
              <h3 className="font-display-arena text-xl text-arena-ink">
                FFA lobby scoring setup
              </h3>
              <p className="text-xs text-arena-muted">
                Distribute seeded teams across lobbies and define placement and kill points.
              </p>
            </div>
            <button
              type="submit"
              disabled={busy || snapshot.teams.length < 2}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded bg-live px-3.5 py-2 text-xs font-bold text-live-ink hover:opacity-90 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {ffaLobbies.length > 0 ? "Regenerate lobbies" : "Generate lobbies"}
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-4">
            <label className="text-xs text-arena-muted">
              Teams per lobby
              <input
                type="number"
                min={2}
                max={40}
                value={teamsPerLobby}
                onChange={(e) => setTeamsPerLobby(Number(e.target.value))}
                className="mt-1 w-full rounded border border-arena-rule bg-arena-card px-2.5 py-1.5 text-sm text-arena-ink"
              />
            </label>
            <label className="text-xs text-arena-muted">
              Games per lobby
              <input
                type="number"
                min={1}
                max={16}
                value={gamesCount}
                onChange={(e) => setGamesCount(Number(e.target.value))}
                className="mt-1 w-full rounded border border-arena-rule bg-arena-card px-2.5 py-1.5 text-sm text-arena-ink"
              />
            </label>
            <label className="text-xs text-arena-muted">
              Points per kill
              <input
                type="number"
                min={0}
                max={20}
                value={pointsPerKill}
                onChange={(e) => setPointsPerKill(Number(e.target.value))}
                className="mt-1 w-full rounded border border-arena-rule bg-arena-card px-2.5 py-1.5 text-sm text-arena-ink"
              />
            </label>
            <label className="text-xs text-arena-muted">
              Placement points (1st, 2nd, ...)
              <input
                value={placementText}
                onChange={(e) => setPlacementText(e.target.value)}
                className="mt-1 w-full rounded border border-arena-rule bg-arena-card px-2.5 py-1.5 font-mono text-xs text-arena-ink"
              />
            </label>
          </div>
        </form>
      )}

      {!activeLobby ? (
        <div className="rounded border border-dashed border-arena-rule-strong bg-arena-panel p-10 text-center">
          <p className="font-display-arena text-2xl text-arena-ink">
            No FFA lobbies generated yet
          </p>
          <p className="mt-1 text-sm text-arena-muted">
            {isAdmin
              ? "Add at least 2 teams, then click Generate lobbies above."
              : "The organizer is configuring the lobbies and scoring rules."}
          </p>
        </div>
      ) : (
        <div className="space-y-4 rounded border border-arena-rule bg-arena-panel p-4">
          {/* Lobby Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-arena-rule pb-3">
            <div className="flex flex-wrap gap-2">
              {ffaLobbies.map((lobby) => {
                const stage = stageMap.get(lobby.stageId);
                const selected = lobby.id === activeLobby.id;
                return (
                  <button
                    key={lobby.id}
                    type="button"
                    onClick={() => {
                      setSelectedLobbyId(lobby.id);
                      setSelectedGame(1);
                    }}
                    className={`whitespace-nowrap rounded px-3 py-1.5 text-xs font-semibold ${
                      selected
                        ? "bg-signal text-signal-ink"
                        : "border border-arena-rule bg-arena-card text-arena-ink-2 hover:bg-arena-elevated"
                    }`}
                  >
                    {stage && stages.length > 1 ? `${stage.name}: ` : ""}
                    {lobby.name} ({lobby.standings.length})
                  </button>
                );
              })}
            </div>

            <div className="text-xs text-arena-muted">
              {activeLobby.pointsPerKill} pt per kill,{" "}
              {activeLobby.gamesCount} games
            </div>
          </div>

          {/* Game Selector + Save */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {Array.from(
                { length: activeLobby.gamesCount },
                (_, idx) => idx + 1,
              ).map((gNum) => (
                <button
                  key={gNum}
                  type="button"
                  onClick={() => setSelectedGame(gNum)}
                  className={`rounded px-2.5 py-1 text-xs font-semibold ${
                    activeGame === gNum
                      ? "border border-edge-win bg-arena-card text-edge-win"
                      : "border border-arena-rule bg-arena-ground text-arena-muted hover:text-arena-ink"
                  }`}
                >
                  Game {gNum}
                </button>
              ))}
            </div>

            {isAdmin && (
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveGameScores}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded bg-signal px-3.5 py-1.5 text-xs font-bold text-signal-ink hover:bg-signal-hover disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                Save Game {activeGame} scores
              </button>
            )}
          </div>

          {/* Live Standings & Scoring Table */}
          <div className="overflow-x-auto rounded border border-arena-rule">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-arena-rule bg-arena-card text-arena-muted">
                <tr>
                  <th className="px-3 py-2.5 font-medium">Rank</th>
                  <th className="px-3 py-2.5 font-medium">Team</th>
                  <th className="px-3 py-2.5 font-medium">
                    G{activeGame} Place
                  </th>
                  <th className="px-3 py-2.5 font-medium">
                    G{activeGame} Kills
                  </th>
                  <th className="px-3 py-2.5 font-medium">
                    G{activeGame} Pts
                  </th>
                  <th className="px-3 py-2.5 font-medium">Place pts</th>
                  <th className="px-3 py-2.5 font-medium">Total kills</th>
                  <th className="px-3 py-2.5 font-medium">Total pts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-arena-rule">
                {activeLobby.standings.map((row, idx) => {
                  const gameRec = row.games.find(
                    (g) => g.gameNumber === activeGame,
                  );
                  const draft = getDraftValue(
                    activeLobby.id,
                    activeGame,
                    row.teamId,
                    gameRec?.placement ?? 0,
                    gameRec?.kills ?? 0,
                  );

                  return (
                    <tr
                      key={row.teamId}
                      className={idx < topPerLobby ? "bg-live-soft/30" : undefined}
                    >
                      <td className="px-3 py-2.5 font-mono text-arena-muted">
                        #{idx + 1}
                      </td>
                      <td className="px-3 py-2.5 font-semibold text-arena-ink">
                        {row.tag && (
                          <span className="mr-1.5 font-display-arena text-sm text-signal">
                            {row.tag}
                          </span>
                        )}
                        {row.name}
                      </td>
                      <td className="px-3 py-2">
                        {isAdmin ? (
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={draft.placement}
                            onChange={(e) =>
                              setDraftField(
                                activeLobby.id,
                                activeGame,
                                row.teamId,
                                "placement",
                                Number(e.target.value),
                                gameRec?.placement ?? 0,
                                gameRec?.kills ?? 0,
                              )
                            }
                            aria-label={`${row.name} Game ${activeGame} placement`}
                            className="w-16 rounded border border-arena-rule bg-arena-card px-2 py-1 font-mono text-xs text-arena-ink"
                          />
                        ) : (
                          <span className="font-mono text-arena-ink-2">
                            {gameRec?.placement ? `#${gameRec.placement}` : "-"}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        {isAdmin ? (
                          <input
                            type="number"
                            min={0}
                            max={200}
                            value={draft.kills}
                            onChange={(e) =>
                              setDraftField(
                                activeLobby.id,
                                activeGame,
                                row.teamId,
                                "kills",
                                Number(e.target.value),
                                gameRec?.placement ?? 0,
                                gameRec?.kills ?? 0,
                              )
                            }
                            aria-label={`${row.name} Game ${activeGame} kills`}
                            className="w-16 rounded border border-arena-rule bg-arena-card px-2 py-1 font-mono text-xs text-arena-ink"
                          />
                        ) : (
                          <span className="font-mono text-arena-ink-2">
                            {gameRec?.kills ?? 0}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono tabular-nums text-arena-ink-2">
                        {gameRec?.totalPts ?? 0}
                      </td>
                      <td className="px-3 py-2 font-mono tabular-nums text-arena-muted">
                        {row.placementPoints}
                      </td>
                      <td className="px-3 py-2 font-mono tabular-nums text-arena-ink-2">
                        {row.totalKills}
                      </td>
                      <td className="px-3 py-2 font-display-arena text-lg tabular-nums text-signal">
                        {row.totalPoints}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Stage Advancement Bar */}
          {isAdmin && (
            <div className="flex flex-wrap items-end justify-between gap-3 border-t border-arena-rule pt-3">
              <div className="flex flex-wrap items-end gap-3">
                <label className="text-xs text-arena-muted">
                  Advance top teams per lobby
                  <input
                    type="number"
                    min={1}
                    max={32}
                    value={topPerLobby}
                    onChange={(e) => setTopPerLobby(Number(e.target.value))}
                    className="mt-1 block w-28 rounded border border-arena-rule bg-arena-card px-2.5 py-1.5 text-xs text-arena-ink"
                  />
                </label>

                <label className="text-xs text-arena-muted">
                  Next stage format
                  <select
                    value={advanceFormat}
                    onChange={(e) =>
                      setAdvanceFormat(
                        e.target.value as
                          | "ffa_lobbies"
                          | "single_elimination"
                          | "double_elimination",
                      )
                    }
                    className="mt-1 block rounded border border-arena-rule bg-arena-card px-2.5 py-1.5 text-xs text-arena-ink"
                  >
                    <option value="ffa_lobbies">Finals FFA Lobby</option>
                    <option value="single_elimination">
                      Single Elimination Bracket
                    </option>
                    <option value="double_elimination">
                      Double Elimination Bracket
                    </option>
                  </select>
                </label>
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={handleAdvanceStage}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded border border-live/50 bg-live-soft px-3.5 py-2 text-xs font-bold text-live hover:opacity-90 disabled:opacity-50"
              >
                <ArrowUpRight className="h-3.5 w-3.5" />
                Advance top teams
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
