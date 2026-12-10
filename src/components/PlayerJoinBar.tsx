"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, CheckCircle2, Copy, KeyRound, UserPlus, X } from "lucide-react";
import type { TournamentSnapshot } from "@/lib/tournament-service";
import { useI18n } from "./I18nProvider";

interface PlayerJoinBarProps {
  snapshot: TournamentSnapshot;
  initialInviteCode?: string | null;
  onUpdated: (snapshot: TournamentSnapshot) => void;
}

export function PlayerJoinBar({
  snapshot,
  initialInviteCode,
  onUpdated,
}: PlayerJoinBarProps) {
  const { t } = useI18n();
  const { tournament, currentUser, myTeamId, teams } = snapshot;
  const myTeam = myTeamId ? teams.find((t) => t.id === myTeamId) : undefined;

  const [joinOpen, setJoinOpen] = useState(Boolean(initialInviteCode));
  const [joinTab, setJoinTab] = useState<"create" | "code">(
    initialInviteCode ? "code" : "create",
  );
  const [teamName, setTeamName] = useState("");
  const [teamTag, setTeamTag] = useState("");
  const [members, setMembers] = useState<string[]>(() =>
    Array.from(
      { length: tournament.playersPerTeam + tournament.subsPerTeam },
      (_, idx) => (idx === 0 && currentUser ? currentUser.username : ""),
    ),
  );
  const [inviteCode, setInviteCode] = useState(initialInviteCode ?? "");
  const [gamerTag, setGamerTag] = useState(currentUser?.username ?? "");

  const [copiedInvite, setCopiedInvite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isFull = teams.length >= tournament.teamCount;

  async function handleCreateTeam(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const memberList = members
        .map((val, idx) => {
          const isSub = idx >= tournament.playersPerTeam;
          return {
            slotIndex: isSub
              ? idx - tournament.playersPerTeam + 1
              : idx + 1,
            role: (isSub ? "sub" : "starter") as "starter" | "sub",
            gamerTag: val.trim(),
          };
        })
        .filter((m) => m.gamerTag !== "");

      const res = await fetch(`/api/tournaments/${tournament.slug}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "create_team",
          name: teamName.trim(),
          tag: teamTag.trim(),
          members: memberList,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not join tournament.");
        return;
      }
      setJoinOpen(false);
      onUpdated(data as TournamentSnapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setBusy(false);
    }
  }

  async function handleJoinByCode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/tournaments/${tournament.slug}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "join_code",
          inviteCode: inviteCode.trim(),
          gamerTag: gamerTag.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Invalid invite code.");
        return;
      }
      setJoinOpen(false);
      onUpdated(data as TournamentSnapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleCheckIn() {
    if (!myTeam) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/tournaments/${tournament.slug}/checkin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamId: myTeam.id,
          checkedIn: !myTeam.checkedIn,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not update check-in.");
        return;
      }
      onUpdated(data as TournamentSnapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setBusy(false);
    }
  }

  function copyInviteLink() {
    if (!myTeam?.inviteCode || typeof window === "undefined") return;
    const url = `${window.location.origin}/t/${tournament.slug}?joinTeam=${encodeURIComponent(myTeam.inviteCode)}`;
    navigator.clipboard.writeText(url);
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 2000);
  }

  return (
    <div className="mb-6 rounded border border-arena-rule bg-arena-panel px-5 py-3.5">
      {error && (
        <div className="mb-3 rounded border border-danger/50 bg-danger-soft p-2.5 text-xs text-arena-ink">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span
            className={`rounded border px-2 py-0.5 font-medium ${
              tournament.registrationOpen
                ? "border-live/50 bg-live-soft text-live"
                : "border-arena-rule bg-arena-card text-arena-muted"
            }`}
          >
            {tournament.registrationOpen
              ? t("join.regOpen")
              : t("join.regClosed")}
          </span>
          <span
            className={`rounded border px-2 py-0.5 font-medium ${
              tournament.checkInOpen
                ? "border-signal/50 bg-signal-soft text-signal"
                : "border-arena-rule bg-arena-card text-arena-muted"
            }`}
          >
            {tournament.checkInOpen
              ? t("join.checkOpen")
              : t("join.checkClosed")}
          </span>

          {myTeam && (
            <span className="font-semibold text-arena-ink">
              {t("join.yourTeam", {
                team: `${myTeam.tag ? `[${myTeam.tag}] ` : ""}${myTeam.name}`,
                seed: myTeam.seed,
              })}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {myTeam ? (
            <>
              {myTeam.inviteCode && (
                <button
                  type="button"
                  onClick={copyInviteLink}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded border border-arena-rule bg-arena-card px-3 py-1.5 text-xs font-medium text-arena-ink-2 hover:bg-arena-elevated"
                >
                  {copiedInvite ? (
                    <Check className="h-3.5 w-3.5 text-live" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedInvite
                    ? t("join.copiedInvite")
                    : t("join.inviteCodeBtn", { code: myTeam.inviteCode })}
                </button>
              )}

              {tournament.checkInOpen &&
                currentUser &&
                myTeam.captainUserId === currentUser.id && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleToggleCheckIn}
                    className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded px-3 py-1.5 text-xs font-bold ${
                      myTeam.checkedIn
                        ? "border border-live/50 bg-live-soft text-live"
                        : "bg-signal text-signal-ink hover:bg-signal-hover"
                    }`}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {myTeam.checkedIn
                      ? t("join.checkedIn")
                      : t("join.checkInNow")}
                  </button>
                )}
            </>
          ) : !currentUser ? (
            tournament.registrationOpen && (
              <div className="flex items-center gap-2">
                <Link
                  href={`/login?next=/t/${tournament.slug}${initialInviteCode ? `?joinTeam=${encodeURIComponent(initialInviteCode)}` : ""}`}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded bg-signal px-3.5 py-1.5 text-xs font-bold text-signal-ink hover:bg-signal-hover"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  {t("join.signInToJoin")}
                </Link>
              </div>
            )
          ) : (
            tournament.registrationOpen && (
              <button
                type="button"
                onClick={() => setJoinOpen(true)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded bg-signal px-3.5 py-1.5 text-xs font-bold text-signal-ink hover:bg-signal-hover"
              >
                <UserPlus className="h-3.5 w-3.5" />
                {t("join.joinBtn")}
              </button>
            )
          )}
        </div>
      </div>

      {/* Join Dialog */}
      {joinOpen && currentUser && !myTeam && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-arena-ground/80 p-4">
          <div className="w-full max-w-lg rounded border border-arena-rule-strong bg-arena-panel p-5">
            <div className="flex items-center justify-between border-b border-arena-rule pb-3">
              <h3 className="font-display-arena text-2xl text-arena-ink">
                {t("join.modalTitle", { title: tournament.title })}
              </h3>
              <button
                type="button"
                onClick={() => setJoinOpen(false)}
                aria-label="Close join dialog"
                className="rounded border border-arena-rule bg-arena-card p-1.5 text-arena-ink-2 hover:bg-arena-elevated"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={() => setJoinTab("create")}
                className={`rounded px-3 py-1.5 text-xs font-semibold ${
                  joinTab === "create"
                    ? "bg-signal text-signal-ink"
                    : "border border-arena-rule bg-arena-card text-arena-ink-2"
                }`}
              >
                {t("join.registerNewTeam")}
              </button>
              <button
                type="button"
                onClick={() => setJoinTab("code")}
                className={`inline-flex items-center gap-1 rounded px-3 py-1.5 text-xs font-semibold ${
                  joinTab === "code"
                    ? "bg-signal text-signal-ink"
                    : "border border-arena-rule bg-arena-card text-arena-ink-2"
                }`}
              >
                <KeyRound className="h-3.5 w-3.5" />
                {t("join.useInviteCode")}
              </button>
            </div>

            {joinTab === "create" ? (
              <form onSubmit={handleCreateTeam} className="mt-4 space-y-3">
                {isFull && (
                  <p className="text-xs text-danger">
                    Team slots are currently full ({teams.length}/
                    {tournament.teamCount}). You can still join an existing team via invite code.
                  </p>
                )}
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="text-xs text-arena-muted sm:col-span-2">
                    {t("join.teamName")}
                    <input
                      required
                      value={teamName}
                      onChange={(e) => setTeamName(e.target.value)}
                      placeholder="Vanguard Five"
                      className="mt-1 w-full rounded border border-arena-rule bg-arena-card px-3 py-2 text-sm text-arena-ink"
                    />
                  </label>
                  <label className="text-xs text-arena-muted">
                    {t("join.tag")}
                    <input
                      value={teamTag}
                      onChange={(e) => setTeamTag(e.target.value)}
                      placeholder="VGD"
                      className="mt-1 w-full rounded border border-arena-rule bg-arena-card px-2.5 py-2 text-sm text-arena-ink"
                    />
                  </label>
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  {members.map((val, idx) => {
                    const isSub = idx >= tournament.playersPerTeam;
                    const label = isSub
                      ? `Sub ${idx - tournament.playersPerTeam + 1}`
                      : `Player ${idx + 1}`;
                    return (
                      <input
                        key={idx}
                        value={val}
                        onChange={(e) => {
                          const next = [...members];
                          next[idx] = e.target.value;
                          setMembers(next);
                        }}
                        placeholder={label}
                        className="rounded border border-arena-rule bg-arena-card px-3 py-1.5 text-xs text-arena-ink"
                      />
                    );
                  })}
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setJoinOpen(false)}
                    className="rounded border border-arena-rule bg-arena-card px-4 py-2 text-xs text-arena-ink-2"
                  >
                    {t("join.cancel")}
                  </button>
                  <button
                    type="submit"
                    disabled={busy || isFull}
                    className="rounded bg-signal px-4 py-2 text-xs font-bold text-signal-ink hover:bg-signal-hover disabled:opacity-50"
                  >
                    {t("join.registerTeam")}
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleJoinByCode} className="mt-4 space-y-3">
                <label className="block text-xs text-arena-muted">
                  {t("join.inviteLabel")}
                  <input
                    required
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value)}
                    placeholder="e.g. A1B2C3D4"
                    className="mt-1 w-full rounded border border-arena-rule bg-arena-card px-3 py-2 font-mono text-sm text-arena-ink"
                  />
                </label>
                <label className="block text-xs text-arena-muted">
                  {t("join.ignLabel")}
                  <input
                    value={gamerTag}
                    onChange={(e) => setGamerTag(e.target.value)}
                    placeholder={currentUser.username}
                    className="mt-1 w-full rounded border border-arena-rule bg-arena-card px-3 py-2 text-sm text-arena-ink"
                  />
                </label>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setJoinOpen(false)}
                    className="rounded border border-arena-rule bg-arena-card px-4 py-2 text-xs text-arena-ink-2"
                  >
                    {t("join.cancel")}
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded bg-signal px-4 py-2 text-xs font-bold text-signal-ink hover:bg-signal-hover disabled:opacity-50"
                  >
                    {t("join.joinTeam")}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
