"use client";

import { useState } from "react";
import { Download, FileSpreadsheet, Link2, Plus, Trash2, Upload, CheckCircle2, AlertCircle } from "lucide-react";
import type { RosterImportPreview } from "@/lib/roster-io";
import type { TeamWithMembers, TournamentSnapshot } from "@/lib/tournament-service";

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
  const { tournament, teams, isAdmin } = snapshot;

  const [googleUrl, setGoogleUrl] = useState("");
  const [preview, setPreview] = useState<RosterImportPreview | null>(null);
  const [sourceLabel, setSourceLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Quick manual team creation state
  const [newTeamName, setNewTeamName] = useState("");
  const [newTeamTag, setNewTeamTag] = useState("");
  const [newMembers, setNewMembers] = useState<string[]>(() =>
    Array.from(
      { length: tournament.playersPerTeam + tournament.subsPerTeam },
      () => "",
    ),
  );

  const hasMatches = snapshot.matches.length > 0;
  const configReady =
    tournament.teamCount >= 2 && tournament.playersPerTeam >= 1;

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
      setMessage(`Imported ${validTeams.length} teams from ${sourceLabel}.`);
      onUpdated(data.snapshot as TournamentSnapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import commit failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddTeam(e: React.FormEvent) {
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
          seed: teams.length + 1,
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
      setNewMembers(
        Array.from(
          { length: tournament.playersPerTeam + tournament.subsPerTeam },
          () => "",
        ),
      );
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
    <div className="space-y-6">
      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {message && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{message}</span>
        </div>
      )}

      {isAdmin && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                Config-Matched Template &amp; Roster Import
              </h3>
              <p className="mt-0.5 text-xs text-slate-400">
                Unlocked for your configured format:{" "}
                <strong className="text-cyan-300">
                  {tournament.teamCount} teams
                </strong>{" "}
                &times;{" "}
                <strong className="text-cyan-300">
                  {tournament.playersPerTeam} starter(s)
                </strong>
                {tournament.subsPerTeam > 0
                  ? ` + ${tournament.subsPerTeam} sub(s)`
                  : ""}
                . Download the exact template, edit offline, and upload back.
              </p>
            </div>

            {configReady && adminToken && (
              <div className="flex flex-wrap gap-2">
                <a
                  href={`/api/tournaments/${tournament.slug}/template?format=xlsx&token=${encodeURIComponent(adminToken)}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  Download .xlsx Template
                </a>
                <a
                  href={`/api/tournaments/${tournament.slug}/template?format=csv&token=${encodeURIComponent(adminToken)}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
                >
                  <Download className="h-4 w-4" />
                  Download .csv Template
                </a>
              </div>
            )}
          </div>

          {hasMatches && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              A bracket is already active. Bulk roster replacement is locked while matches exist; you can still add or edit teams below and regenerate the bracket when ready.
            </div>
          )}

          {!hasMatches && (
            <div className="grid gap-4 md:grid-cols-2">
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-slate-700 bg-slate-950/60 p-5 text-center transition hover:border-cyan-500/60 hover:bg-slate-900">
                <Upload className="mb-2 h-5 w-5 text-cyan-400" />
                <span className="text-xs font-medium text-slate-200">
                  Upload edited .xlsx or .csv file
                </span>
                <span className="mt-1 text-[11px] text-slate-500">
                  Preview and validate before saving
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

              <div className="flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
                  <Link2 className="h-4 w-4 text-cyan-400" />
                  Import from Public Google Sheets
                </div>
                <p className="mt-1 text-[11px] text-slate-500">
                  Share the sheet with &ldquo;Anyone with the link can view&rdquo;
                  using the downloaded template columns.
                </p>
                <div className="mt-3 flex gap-2">
                  <input
                    value={googleUrl}
                    onChange={(e) => setGoogleUrl(e.target.value)}
                    placeholder="https://docs.google.com/spreadsheets/d/..."
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
                  />
                  <button
                    type="button"
                    disabled={busy || !googleUrl.trim()}
                    onClick={handleGoogleSheetPreview}
                    className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-cyan-300 hover:bg-slate-700 disabled:opacity-50"
                  >
                    Preview
                  </button>
                </div>
              </div>
            </div>
          )}

          {preview && (
            <div className="space-y-3 rounded-xl border border-cyan-500/30 bg-slate-950/80 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-cyan-300">
                    Import Validation Preview ({preview.validCount}/
                    {preview.totalRows} valid)
                  </h4>
                  <p className="text-[11px] text-slate-400">
                    Source: {sourceLabel}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setPreview(null)}
                    className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                  >
                    Discard
                  </button>
                  <button
                    type="button"
                    disabled={
                      busy ||
                      preview.globalErrors.length > 0 ||
                      preview.validCount === 0
                    }
                    onClick={handleCommitPreview}
                    className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                  >
                    Confirm &amp; Import {preview.validCount} Teams
                  </button>
                </div>
              </div>

              {preview.globalErrors.map((err, i) => (
                <p key={i} className="text-xs text-rose-300">
                  &bull; {err}
                </p>
              ))}
              {preview.globalWarnings.map((w, i) => (
                <p key={i} className="text-xs text-amber-300">
                  &bull; {w}
                </p>
              ))}

              <div className="max-h-64 overflow-auto rounded-lg border border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-900 text-[11px] uppercase text-slate-400">
                    <tr>
                      <th className="px-3 py-2">Seed</th>
                      <th className="px-3 py-2">Team</th>
                      <th className="px-3 py-2">Roster</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {preview.teams.map((tm) => (
                      <tr key={tm.rowNumber}>
                        <td className="px-3 py-2 font-mono text-slate-400">
                          #{tm.seed}
                        </td>
                        <td className="px-3 py-2 font-medium text-slate-100">
                          [{tm.tag}] {tm.name}
                        </td>
                        <td className="px-3 py-2 text-slate-300">
                          {tm.members.map((m) => m.gamerTag).join(", ") || "—"}
                        </td>
                        <td className="px-3 py-2">
                          {tm.errors.length > 0 ? (
                            <span className="text-rose-300">
                              {tm.errors.join(" ")}
                            </span>
                          ) : tm.warnings.length > 0 ? (
                            <span className="text-amber-300">
                              {tm.warnings.join(" ")}
                            </span>
                          ) : (
                            <span className="text-emerald-300">Ready</span>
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

      {/* Registered Teams List */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-100">
            Registered Teams ({teams.length} / {tournament.teamCount})
          </h3>
        </div>

        {teams.length === 0 ? (
          <p className="text-xs text-slate-400">
            No teams added yet. Use the template importer above or add teams manually below.
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {teams.map((tm) => (
              <div
                key={tm.id}
                className="flex flex-col justify-between rounded-lg border border-slate-800 bg-slate-950/60 p-3"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="truncate text-xs font-semibold text-slate-100">
                      <span className="mr-1.5 font-mono text-slate-400">
                        #{tm.seed}
                      </span>
                      <span className="mr-1.5 font-mono text-cyan-400">
                        [{tm.tag}]
                      </span>
                      {tm.name}
                    </div>
                    {isAdmin && !hasMatches && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleDeleteTeam(tm)}
                        className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-300"
                        title="Remove team"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {tm.members.length === 0 ? (
                      <span className="text-[11px] text-slate-500">
                        No roster members listed
                      </span>
                    ) : (
                      tm.members.map((m) => (
                        <span
                          key={m.id}
                          className={`rounded px-1.5 py-0.5 text-[11px] ${
                            m.role === "sub"
                              ? "bg-slate-800 text-slate-400"
                              : "bg-slate-800/90 text-slate-200"
                          }`}
                        >
                          {m.role === "sub" ? "SUB: " : ""}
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

        {isAdmin && (
          <form
            onSubmit={handleAddTeam}
            className="mt-5 space-y-3 border-t border-slate-800 pt-4"
          >
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Quick Add Team Manually
            </h4>
            <div className="grid gap-2 sm:grid-cols-3">
              <input
                required
                value={newTeamName}
                onChange={(e) => setNewTeamName(e.target.value)}
                placeholder="Team Name"
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
              />
              <input
                value={newTeamTag}
                onChange={(e) => setNewTeamTag(e.target.value)}
                placeholder="Tag (e.g. ALP)"
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
              />
              <button
                type="submit"
                disabled={busy || teams.length >= tournament.teamCount}
                className="inline-flex items-center justify-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-cyan-300 hover:bg-slate-700 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Team (#{teams.length + 1})
              </button>
            </div>
            <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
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
                    className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-xs text-slate-200 placeholder:text-slate-500"
                  />
                );
              })}
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
