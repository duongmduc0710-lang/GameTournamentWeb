"use client";

import { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Link2,
  Pencil,
  Plus,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { RosterImportPreview } from "@/lib/roster-io";
import type {
  TeamWithMembers,
  TournamentSnapshot,
} from "@/lib/tournament-service";
import { useI18n } from "./I18nProvider";

interface RosterImportPanelProps {
  snapshot: TournamentSnapshot;
  adminToken: string | null;
  onUpdated: (snapshot: TournamentSnapshot) => void;
}

export function RosterImportPanel({
  snapshot,
  adminToken,
  onUpdated,
}: RosterImportPanelProps) {
  const { t } = useI18n();
  const { tournament, teams, isAdmin } = snapshot;

  // Add teams dialog state (Manual vs Import)
  const [addOpen, setAddOpen] = useState(false);
  const [addTab, setAddTab] = useState<"manual" | "import">("manual");
  const [importBehavior, setImportBehavior] = useState<"replace" | "append">(
    teams.length > 0 ? "append" : "replace",
  );

  // Edit team config inline panel state (available anytime, even after import)
  const [configOpen, setConfigOpen] = useState(false);
  const [cfgTeamCount, setCfgTeamCount] = useState(tournament.teamCount);
  const [cfgPlayersPerTeam, setCfgPlayersPerTeam] = useState(
    tournament.playersPerTeam,
  );
  const [cfgSubsPerTeam, setCfgSubsPerTeam] = useState(tournament.subsPerTeam);

  // Edit existing team modal state
  const [editingTeam, setEditingTeam] = useState<TeamWithMembers | null>(null);
  const [editSeed, setEditSeed] = useState(1);
  const [editName, setEditName] = useState("");
  const [editTag, setEditTag] = useState("");
  const [editMembers, setEditMembers] = useState<string[]>([]);

  // Import state
  const [googleUrl, setGoogleUrl] = useState("");
  const [preview, setPreview] = useState<RosterImportPreview | null>(null);
  const [sourceLabel, setSourceLabel] = useState("");

  // Manual team entry state
  const [newTeamName, setNewTeamName] = useState("");
  const [newTeamTag, setNewTeamTag] = useState("");
  const [newTeamSeed, setNewTeamSeed] = useState(teams.length + 1);
  const [newMembers, setNewMembers] = useState<string[]>(() =>
    Array.from(
      { length: tournament.playersPerTeam + tournament.subsPerTeam },
      () => "",
    ),
  );

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const hasMatches = snapshot.matches.length > 0;
  const totalSlots = tournament.playersPerTeam + tournament.subsPerTeam;

  function openAddModal(tab: "manual" | "import" = "manual") {
    setError(null);
    setNewTeamSeed(teams.length + 1);
    setNewMembers(Array.from({ length: totalSlots }, () => ""));
    setImportBehavior(teams.length > 0 ? "append" : "replace");
    setAddTab(tab);
    setAddOpen(true);
  }

  function openEditTeam(tm: TeamWithMembers) {
    setError(null);
    setEditingTeam(tm);
    setEditSeed(tm.seed);
    setEditName(tm.name);
    setEditTag(tm.tag);

    const slots = Array.from({ length: totalSlots }, () => "");
    for (const m of tm.members) {
      const idx =
        m.role === "sub"
          ? tournament.playersPerTeam + (m.slotIndex - 1)
          : m.slotIndex - 1;
      if (idx >= 0 && idx < slots.length) {
        slots[idx] = m.gamerTag;
      }
    }
    setEditMembers(slots);
  }

  async function handleSaveTeamConfig(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/tournaments/${tournament.slug}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(adminToken ? { "x-admin-token": adminToken } : {}),
        },
        body: JSON.stringify({
          teamCount: cfgTeamCount,
          playersPerTeam: cfgPlayersPerTeam,
          subsPerTeam: cfgSubsPerTeam,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to update team settings.");
        return;
      }
      setConfigOpen(false);
      setMessage("Updated team capacity and roster configuration.");
      onUpdated(data as TournamentSnapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setBusy(false);
    }
  }

  async function handleFilePreview(file: File) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("mode", "preview");

      const res = await fetch(`/api/tournaments/${tournament.slug}/import`, {
        method: "POST",
        headers: adminToken ? { "x-admin-token": adminToken } : {},
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to parse file.");
        return;
      }
      setPreview(data.preview);
      setSourceLabel(data.sourceLabel ?? file.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleGoogleSheetPreview() {
    if (!googleUrl.trim()) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/tournaments/${tournament.slug}/import`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(adminToken ? { "x-admin-token": adminToken } : {}),
        },
        body: JSON.stringify({
          mode: "preview",
          googleSheetUrl: googleUrl.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to fetch Google Sheet.");
        return;
      }
      setPreview(data.preview);
      setSourceLabel("Google Sheets");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCommitPreview() {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      const validTeams = preview.teams.filter((t) => t.errors.length === 0);
      const res = await fetch(`/api/tournaments/${tournament.slug}/import`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(adminToken ? { "x-admin-token": adminToken } : {}),
        },
        body: JSON.stringify({
          mode: "commit",
          importBehavior,
          teams: validTeams.map((t) => ({
            seed: t.seed,
            name: t.name,
            tag: t.tag,
            members: t.members,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to save imported teams.");
        return;
      }
      setPreview(null);
      setAddOpen(false);
      setMessage(`Imported ${validTeams.length} teams from ${sourceLabel}.`);
      onUpdated(data.snapshot as TournamentSnapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveManualTeam(e: React.FormEvent) {
    e.preventDefault();
    if (!newTeamName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const members = newMembers
        .map((gamerTag, idx) => {
          const isSub = idx >= tournament.playersPerTeam;
          return {
            slotIndex: isSub
              ? idx - tournament.playersPerTeam + 1
              : idx + 1,
            role: (isSub ? "sub" : "starter") as "starter" | "sub",
            gamerTag: gamerTag.trim(),
          };
        })
        .filter((m) => m.gamerTag !== "");

      const res = await fetch(`/api/tournaments/${tournament.slug}/teams`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(adminToken ? { "x-admin-token": adminToken } : {}),
        },
        body: JSON.stringify({
          seed: newTeamSeed,
          name: newTeamName.trim(),
          tag: newTeamTag.trim(),
          members,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to add team.");
        return;
      }
      setNewTeamName("");
      setNewTeamTag("");
      setNewTeamSeed((s) => s + 1);
      setNewMembers(Array.from({ length: totalSlots }, () => ""));
      setMessage(`Added team "${newTeamName.trim()}".`);
      setAddOpen(false);
      onUpdated(data as TournamentSnapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateTeam(e: React.FormEvent) {
    e.preventDefault();
    if (!editingTeam || !editName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const members = editMembers
        .map((gamerTag, idx) => {
          const isSub = idx >= tournament.playersPerTeam;
          return {
            slotIndex: isSub
              ? idx - tournament.playersPerTeam + 1
              : idx + 1,
            role: (isSub ? "sub" : "starter") as "starter" | "sub",
            gamerTag: gamerTag.trim(),
          };
        })
        .filter((m) => m.gamerTag !== "");

      const res = await fetch(`/api/tournaments/${tournament.slug}/teams`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(adminToken ? { "x-admin-token": adminToken } : {}),
        },
        body: JSON.stringify({
          teamId: editingTeam.id,
          seed: editSeed,
          name: editName.trim(),
          tag: editTag.trim(),
          members,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to update team.");
        return;
      }
      setEditingTeam(null);
      setMessage(`Updated team "${editName.trim()}".`);
      onUpdated(data as TournamentSnapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleCheckIn(team: TeamWithMembers) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/tournaments/${tournament.slug}/checkin`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(adminToken ? { "x-admin-token": adminToken } : {}),
        },
        body: JSON.stringify({
          teamId: team.id,
          checkedIn: !team.checkedIn,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to toggle check-in.");
        return;
      }
      onUpdated(data as TournamentSnapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteTeam(team: TeamWithMembers) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/tournaments/${tournament.slug}/teams?teamId=${encodeURIComponent(team.id)}`,
        {
          method: "DELETE",
          headers: adminToken ? { "x-admin-token": adminToken } : {},
        },
      );
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to delete team.");
        return;
      }
      onUpdated(data as TournamentSnapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {error && (
        <div className="flex items-center gap-2 rounded border border-danger/50 bg-danger-soft p-3 text-xs text-arena-ink">
          <AlertCircle className="h-4 w-4 shrink-0 text-danger" />
          <span>{error}</span>
        </div>
      )}
      {message && (
        <div className="flex items-center gap-2 rounded border border-live/50 bg-live-soft p-3 text-xs text-arena-ink">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-live" />
          <span>{message}</span>
        </div>
      )}

      {/* Teams Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-arena-rule bg-arena-panel px-4 py-3.5">
        <div>
          <h3 className="font-display-arena text-xl text-arena-ink">
            {t("teams.heading")}
          </h3>
          <p className="text-xs text-arena-muted">
            {t("teams.summary", {
              count: teams.length,
              max: tournament.teamCount,
              players: tournament.playersPerTeam,
              subs: tournament.subsPerTeam,
            })}
          </p>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setCfgTeamCount(tournament.teamCount);
                setCfgPlayersPerTeam(tournament.playersPerTeam);
                setCfgSubsPerTeam(tournament.subsPerTeam);
                setConfigOpen((prev) => !prev);
              }}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded border border-arena-rule bg-arena-card px-3 py-2 text-xs font-medium text-arena-ink-2 hover:bg-arena-elevated"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              {t("teams.teamConfig")}
            </button>

            <button
              type="button"
              onClick={() => openAddModal("manual")}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded bg-signal px-3.5 py-2 text-xs font-bold text-signal-ink hover:bg-signal-hover"
            >
              <Plus className="h-4 w-4" />
              {t("teams.addTeams")}
            </button>
          </div>
        )}
      </div>

      {/* Inline Post-Import Team Config Editor */}
      {isAdmin && configOpen && (
        <form
          onSubmit={handleSaveTeamConfig}
          className="rounded border border-signal/50 bg-arena-panel p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold text-arena-ink">
              Adjust team capacity and roster size
            </h4>
            <button
              type="button"
              onClick={() => setConfigOpen(false)}
              className="text-xs text-arena-muted hover:text-arena-ink"
            >
              Close
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <label className="text-xs text-arena-muted">
              Max teams
              <input
                type="number"
                min={2}
                max={128}
                value={cfgTeamCount}
                onChange={(e) => setCfgTeamCount(Number(e.target.value))}
                className="mt-1 w-full rounded border border-arena-rule bg-arena-card px-3 py-1.5 text-sm text-arena-ink"
              />
            </label>
            <label className="text-xs text-arena-muted">
              Players per team
              <input
                type="number"
                min={1}
                max={12}
                value={cfgPlayersPerTeam}
                onChange={(e) => setCfgPlayersPerTeam(Number(e.target.value))}
                className="mt-1 w-full rounded border border-arena-rule bg-arena-card px-3 py-1.5 text-sm text-arena-ink"
              />
            </label>
            <label className="text-xs text-arena-muted">
              Subs per team
              <input
                type="number"
                min={0}
                max={6}
                value={cfgSubsPerTeam}
                onChange={(e) => setCfgSubsPerTeam(Number(e.target.value))}
                className="mt-1 w-full rounded border border-arena-rule bg-arena-card px-3 py-1.5 text-sm text-arena-ink"
              />
            </label>
            <div className="flex items-end">
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded bg-signal px-3 py-2 text-xs font-bold text-signal-ink hover:bg-signal-hover disabled:opacity-50"
              >
                Save team config
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Teams Grid (single containment layer — no nested cards) */}
      {teams.length === 0 ? (
        <div className="rounded border border-dashed border-arena-rule-strong bg-arena-panel p-10 text-center">
          <p className="font-display-arena text-2xl text-arena-ink">
            No teams registered
          </p>
          <p className="mt-1 text-sm text-arena-muted">
            {isAdmin
              ? 'Click "Add teams" to enter teams manually or download your tailored Excel/CSV template.'
              : "No teams have been published yet."}
          </p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {teams.map((tm) => (
            <div
              key={tm.id}
              className="flex flex-col justify-between rounded border border-arena-rule bg-arena-panel p-3.5"
            >
              <div>
                <div className="flex items-center justify-between gap-2 border-b border-arena-rule/70 pb-2">
                  <div className="min-w-0 truncate text-sm font-semibold text-arena-ink">
                    <span className="mr-1.5 font-mono text-xs text-arena-muted">
                      #{tm.seed}
                    </span>
                    {tm.tag && (
                      <span className="mr-1.5 font-display-arena text-base text-signal">
                        {tm.tag}
                      </span>
                    )}
                    <span>{tm.name}</span>
                  </div>

                  {isAdmin && (
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleToggleCheckIn(tm)}
                        aria-label={`Toggle check-in for ${tm.name}`}
                        className={`rounded border px-2 py-1 text-[11px] font-medium ${
                          tm.checkedIn
                            ? "border-live/50 bg-live-soft text-live"
                            : "border-arena-rule bg-arena-card text-arena-muted"
                        }`}
                      >
                        {tm.checkedIn ? "Checked in" : "Absent"}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => openEditTeam(tm)}
                        aria-label={`Edit ${tm.name}`}
                        className="rounded border border-arena-rule bg-arena-card p-1.5 text-arena-ink-2 hover:bg-arena-elevated"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleDeleteTeam(tm)}
                        aria-label={`Remove ${tm.name}`}
                        className="rounded border border-arena-rule bg-arena-card p-1.5 text-arena-muted hover:border-danger/60 hover:text-danger"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {isAdmin && tm.inviteCode && (
                  <div className="mt-1.5 text-[11px] text-arena-muted">
                    Invite code:{" "}
                    <span className="font-mono text-arena-ink-2">
                      {tm.inviteCode}
                    </span>
                  </div>
                )}

                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {tm.members.length === 0 ? (
                    <span className="text-xs text-arena-muted">
                      No players listed
                    </span>
                  ) : (
                    tm.members.map((m) => (
                      <span
                        key={m.id}
                        className={`rounded border px-2 py-0.5 text-xs ${
                          m.role === "sub"
                            ? "border-arena-rule bg-arena-ground text-arena-muted"
                            : "border-arena-rule bg-arena-card text-arena-ink-2"
                        }`}
                      >
                        {m.role === "sub" ? "Sub: " : ""}
                        {m.gamerTag}
                      </span>
                    ))
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Unified Add Teams Modal (Manual + Import) */}
      {addOpen && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-arena-ground/80 p-4">
          <div className="flex max-h-[90dvh] w-full max-w-2xl flex-col rounded border border-arena-rule-strong bg-arena-panel">
            <div className="flex items-center justify-between border-b border-arena-rule px-5 py-4">
              <div>
                <h3 className="font-display-arena text-2xl text-arena-ink">
                  {t("teams.addTeams")}
                </h3>
                <p className="text-xs text-arena-muted">
                  Configured for {tournament.teamCount} max teams,{" "}
                  {tournament.playersPerTeam} starters and{" "}
                  {tournament.subsPerTeam} subs per team.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                aria-label="Close add teams dialog"
                className="rounded border border-arena-rule bg-arena-card p-1.5 text-arena-ink-2 hover:bg-arena-elevated"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex gap-2 border-b border-arena-rule px-5 py-2.5">
              <button
                type="button"
                onClick={() => setAddTab("manual")}
                className={`rounded px-3 py-1.5 text-xs font-semibold ${
                  addTab === "manual"
                    ? "bg-signal text-signal-ink"
                    : "border border-arena-rule bg-arena-card text-arena-ink-2 hover:bg-arena-elevated"
                }`}
              >
                {t("teams.manualEntry")}
              </button>
              <button
                type="button"
                onClick={() => setAddTab("import")}
                className={`whitespace-nowrap rounded px-3 py-1.5 text-xs font-semibold ${
                  addTab === "import"
                    ? "bg-signal text-signal-ink"
                    : "border border-arena-rule bg-arena-card text-arena-ink-2 hover:bg-arena-elevated"
                }`}
              >
                {t("teams.importFile")}
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              {addTab === "manual" ? (
                <form onSubmit={handleSaveManualTeam} className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <label className="text-xs text-arena-muted sm:col-span-2">
                      Team name
                      <input
                        required
                        value={newTeamName}
                        onChange={(e) => setNewTeamName(e.target.value)}
                        placeholder="Team Alpha"
                        className="mt-1 w-full rounded border border-arena-rule bg-arena-card px-3 py-2 text-sm text-arena-ink"
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-xs text-arena-muted">
                        Tag
                        <input
                          value={newTeamTag}
                          onChange={(e) => setNewTeamTag(e.target.value)}
                          placeholder="ALP"
                          className="mt-1 w-full rounded border border-arena-rule bg-arena-card px-2.5 py-2 text-sm text-arena-ink"
                        />
                      </label>
                      <label className="text-xs text-arena-muted">
                        Seed
                        <input
                          type="number"
                          min={1}
                          value={newTeamSeed}
                          onChange={(e) =>
                            setNewTeamSeed(Number(e.target.value))
                          }
                          className="mt-1 w-full rounded border border-arena-rule bg-arena-card px-2.5 py-2 text-sm text-arena-ink"
                        />
                      </label>
                    </div>
                  </div>

                  <div>
                    <div className="mb-2 text-xs font-medium text-arena-muted">
                      Roster members
                    </div>
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {newMembers.map((val, idx) => {
                        const isSub = idx >= tournament.playersPerTeam;
                        const label = isSub
                          ? `Sub ${idx - tournament.playersPerTeam + 1}`
                          : `Player ${idx + 1}`;
                        return (
                          <input
                            key={idx}
                            value={val}
                            onChange={(e) => {
                              const next = [...newMembers];
                              next[idx] = e.target.value;
                              setNewMembers(next);
                            }}
                            placeholder={label}
                            className="rounded border border-arena-rule bg-arena-card px-3 py-2 text-xs text-arena-ink placeholder:text-arena-muted"
                          />
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setAddOpen(false)}
                      className="rounded border border-arena-rule bg-arena-card px-4 py-2 text-xs text-arena-ink-2 hover:bg-arena-elevated"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={busy || teams.length >= tournament.teamCount}
                      className="rounded bg-signal px-4 py-2 text-xs font-bold text-signal-ink hover:bg-signal-hover disabled:opacity-50"
                    >
                      {t("teams.saveTeam")}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="space-y-4">
                  {/* Download Template Bar */}
                  {adminToken && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-arena-rule bg-arena-card p-3">
                      <span className="text-xs text-arena-ink-2">
                        Download template for {tournament.teamCount} teams and{" "}
                        {tournament.playersPerTeam} players
                      </span>
                      <div className="flex gap-2">
                        <a
                          href={`/api/tournaments/${tournament.slug}/template?format=xlsx&token=${encodeURIComponent(adminToken)}`}
                          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded border border-signal/50 bg-signal-soft px-3 py-1.5 text-xs font-semibold text-signal hover:bg-signal hover:text-signal-ink"
                        >
                          <FileSpreadsheet className="h-3.5 w-3.5" />
                          {t("teams.downloadXlsx")}
                        </a>
                        <a
                          href={`/api/tournaments/${tournament.slug}/template?format=csv&token=${encodeURIComponent(adminToken)}`}
                          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded border border-arena-rule bg-arena-panel px-3 py-1.5 text-xs font-medium text-arena-ink-2 hover:bg-arena-elevated"
                        >
                          <Download className="h-3.5 w-3.5" />
                          {t("teams.downloadCsv")}
                        </a>
                      </div>
                    </div>
                  )}

                  {/* Import Mode */}
                  <div className="flex flex-wrap items-center gap-4 text-xs text-arena-ink-2">
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="radio"
                        name="importBehavior"
                        checked={importBehavior === "append"}
                        onChange={() => setImportBehavior("append")}
                      />
                      Add to existing teams
                    </label>
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="radio"
                        name="importBehavior"
                        checked={importBehavior === "replace"}
                        onChange={() => setImportBehavior("replace")}
                      />
                      Replace all teams{" "}
                      {hasMatches ? "(clears active bracket)" : ""}
                    </label>
                  </div>

                  {/* Upload & Google Sheets */}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="flex cursor-pointer flex-col items-center justify-center rounded border border-dashed border-arena-rule-strong bg-arena-card p-4 text-center hover:border-signal">
                      <Upload className="mb-1.5 h-4 w-4 text-signal" />
                      <span className="text-xs font-medium text-arena-ink">
                        Upload .xlsx or .csv file
                      </span>
                      <input
                        type="file"
                        accept=".csv,.xlsx"
                        disabled={busy}
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) handleFilePreview(file);
                          e.currentTarget.value = "";
                        }}
                      />
                    </label>

                    <div className="flex flex-col justify-between rounded border border-arena-rule bg-arena-card p-3.5">
                      <div className="flex items-center gap-1.5 text-xs font-medium text-arena-ink">
                        <Link2 className="h-3.5 w-3.5 text-signal" />
                        Public Google Sheets link
                      </div>
                      <div className="mt-2 flex gap-2">
                        <input
                          value={googleUrl}
                          onChange={(e) => setGoogleUrl(e.target.value)}
                          placeholder="https://docs.google.com/spreadsheets/d/..."
                          className="flex-1 rounded border border-arena-rule bg-arena-panel px-2.5 py-1.5 text-xs text-arena-ink"
                        />
                        <button
                          type="button"
                          disabled={busy || !googleUrl.trim()}
                          onClick={handleGoogleSheetPreview}
                          className="rounded border border-arena-rule bg-arena-elevated px-3 py-1.5 text-xs font-semibold text-arena-ink hover:border-arena-rule-strong disabled:opacity-50"
                        >
                          Preview
                        </button>
                      </div>
                    </div>
                  </div>

                  {preview && (
                    <div className="space-y-3 rounded border border-signal/40 bg-arena-card p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-semibold text-arena-ink">
                          Preview ({preview.validCount}/{preview.totalRows} valid
                          from {sourceLabel})
                        </div>
                        <button
                          type="button"
                          disabled={
                            busy ||
                            preview.globalErrors.length > 0 ||
                            preview.validCount === 0
                          }
                          onClick={handleCommitPreview}
                          className="whitespace-nowrap rounded bg-live px-3 py-1.5 text-xs font-bold text-live-ink hover:opacity-90 disabled:opacity-50"
                        >
                          Import {preview.validCount} teams
                        </button>
                      </div>

                      {preview.globalErrors.map((err, i) => (
                        <p key={i} className="text-xs text-danger">
                          {err}
                        </p>
                      ))}

                      <div className="max-h-48 overflow-auto rounded border border-arena-rule">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-arena-panel text-arena-muted">
                            <tr>
                              <th className="px-2.5 py-1.5 font-medium">Seed</th>
                              <th className="px-2.5 py-1.5 font-medium">Team</th>
                              <th className="px-2.5 py-1.5 font-medium">Roster</th>
                              <th className="px-2.5 py-1.5 font-medium">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-arena-rule">
                            {preview.teams.map((tm) => (
                              <tr key={tm.rowNumber}>
                                <td className="px-2.5 py-1.5 font-mono text-arena-muted">
                                  #{tm.seed}
                                </td>
                                <td className="px-2.5 py-1.5 font-medium text-arena-ink">
                                  {tm.tag ? `[${tm.tag}] ` : ""}
                                  {tm.name}
                                </td>
                                <td className="px-2.5 py-1.5 text-arena-muted">
                                  {tm.members.map((m) => m.gamerTag).join(", ") ||
                                    "None"}
                                </td>
                                <td className="px-2.5 py-1.5">
                                  {tm.errors.length > 0 ? (
                                    <span className="text-danger">
                                      {tm.errors.join(" ")}
                                    </span>
                                  ) : tm.warnings.length > 0 ? (
                                    <span className="text-warn">
                                      {tm.warnings.join(" ")}
                                    </span>
                                  ) : (
                                    <span className="text-live">Ready</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Edit Existing Team Modal (works anytime after import or bracket generation) */}
      {editingTeam && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-arena-ground/80 p-4">
          <form
            onSubmit={handleUpdateTeam}
            className="w-full max-w-lg space-y-4 rounded border border-arena-rule-strong bg-arena-panel p-5"
          >
            <div className="flex items-center justify-between border-b border-arena-rule pb-3">
              <h3 className="font-display-arena text-2xl text-arena-ink">
                Edit team
              </h3>
              <button
                type="button"
                onClick={() => setEditingTeam(null)}
                aria-label="Close edit team dialog"
                className="rounded border border-arena-rule bg-arena-card p-1.5 text-arena-ink-2 hover:bg-arena-elevated"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-xs text-arena-muted sm:col-span-2">
                Team name
                <input
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="mt-1 w-full rounded border border-arena-rule bg-arena-card px-3 py-2 text-sm text-arena-ink"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs text-arena-muted">
                  Tag
                  <input
                    value={editTag}
                    onChange={(e) => setEditTag(e.target.value)}
                    className="mt-1 w-full rounded border border-arena-rule bg-arena-card px-2.5 py-2 text-sm text-arena-ink"
                  />
                </label>
                <label className="text-xs text-arena-muted">
                  Seed
                  <input
                    type="number"
                    min={1}
                    value={editSeed}
                    onChange={(e) => setEditSeed(Number(e.target.value))}
                    className="mt-1 w-full rounded border border-arena-rule bg-arena-card px-2.5 py-2 text-sm text-arena-ink"
                  />
                </label>
              </div>
            </div>

            <div>
              <div className="mb-2 text-xs font-medium text-arena-muted">
                Roster slots
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {editMembers.map((val, idx) => {
                  const isSub = idx >= tournament.playersPerTeam;
                  const label = isSub
                    ? `Sub ${idx - tournament.playersPerTeam + 1}`
                    : `Player ${idx + 1}`;
                  return (
                    <input
                      key={idx}
                      value={val}
                      onChange={(e) => {
                        const next = [...editMembers];
                        next[idx] = e.target.value;
                        setEditMembers(next);
                      }}
                      placeholder={label}
                      className="rounded border border-arena-rule bg-arena-card px-3 py-1.5 text-xs text-arena-ink placeholder:text-arena-muted"
                    />
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingTeam(null)}
                className="rounded border border-arena-rule bg-arena-card px-4 py-2 text-xs text-arena-ink-2 hover:bg-arena-elevated"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded bg-signal px-4 py-2 text-xs font-bold text-signal-ink hover:bg-signal-hover disabled:opacity-50"
              >
                Save changes
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
