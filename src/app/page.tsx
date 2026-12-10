import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { GitBranch, Globe, Radio, ShieldCheck, Table2 } from "lucide-react";
import { CreateTournamentForm } from "@/components/CreateTournamentForm";
import { listPublicTournaments } from "@/lib/tournament-service";

async function RecentTournamentsList() {
  await connection();
  const items = await listPublicTournaments();

  if (items.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/30 p-6 text-center text-xs text-slate-400">
        No tournaments created yet. Create your first tournament on the left to test the live bracket &amp; template importer.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {items.map((item) => (
        <Link
          key={item.id}
          href={`/t/${item.slug}`}
          className="block rounded-xl border border-slate-800 bg-slate-900/50 p-4 transition hover:border-cyan-500/50 hover:bg-slate-900"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-white">
              {item.title}
            </span>
            <span className="rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] font-medium uppercase text-cyan-300">
              {item.status}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            {item.gameTitle} &bull; {item.teamCount} teams ({item.playersPerTeam}v
            {item.playersPerTeam}) &bull;{" "}
            {item.formatType.replace("_", " ")}
          </p>
        </Link>
      ))}
    </div>
  );
}

export default function HomePage() {
  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-10 sm:px-6">
      {/* Hero */}
      <div className="mb-10 flex flex-col justify-between gap-6 border-b border-slate-800/80 pb-8 lg:flex-row lg:items-end">
        <div className="max-w-2xl space-y-3">
          <div className="inline-flex items-center gap-2 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 text-xs font-medium text-cyan-300">
            <Globe className="h-3.5 w-3.5" />
            Open-Source (MIT) • Free Forever • Global Real-Time Brackets
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
            OpenBracket Tournament Engine
          </h1>
          <p className="text-sm leading-relaxed text-slate-300">
            Host competitive online tournaments with configurable team sizes,
            tailored Excel/CSV/Google Sheets roster templates, premade or
            custom DAG winner/loser slot routing, and live zero-reload score &amp;
            rule overrides.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
          {[
            { icon: Table2, label: "Config-Matched XLSX/CSV" },
            { icon: GitBranch, label: "Custom DAG Slot Routing" },
            { icon: Radio, label: "SSE Live Spectator Push" },
            { icon: ShieldCheck, label: "Cascade Conflict Guard" },
          ].map((feat) => {
            const Icon = feat.icon;
            return (
              <div
                key={feat.label}
                className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2.5 text-slate-200"
              >
                <Icon className="h-4 w-4 shrink-0 text-cyan-400" />
                <span className="font-medium">{feat.label}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Main Grid */}
      <div className="grid gap-8 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <CreateTournamentForm />
        </div>

        <div className="space-y-4 lg:col-span-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-white">
              Public Tournaments (Spectate Live)
            </h2>
            <span className="text-xs text-slate-500">Live updates via SSE</span>
          </div>
          <Suspense
            fallback={
              <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-6 text-xs text-slate-400">
                Loading tournaments...
              </div>
            }
          >
            <RecentTournamentsList />
          </Suspense>
        </div>
      </div>
    </main>
  );
}
