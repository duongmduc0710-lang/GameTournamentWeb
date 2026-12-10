import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { TopNav } from "@/components/TopNav";
import { TournamentConsole } from "@/components/TournamentConsole";
import { getCurrentUser } from "@/lib/auth";
import { getTournamentSnapshot, ServiceError } from "@/lib/tournament-service";

async function SpectatorLoader({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ joinTeam?: string }>;
}) {
  await connection();
  const { slug } = await params;
  const { joinTeam } = await searchParams;
  const user = await getCurrentUser();

  let snapshot;
  try {
    snapshot = await getTournamentSnapshot(slug, null, user);
  } catch (err) {
    if (err instanceof ServiceError && err.status === 404) {
      notFound();
    }
    throw err;
  }

  return (
    <>
      <TopNav user={user} />
      <TournamentConsole
        initialSnapshot={snapshot}
        mode="spectator"
        initialInviteCode={joinTeam ?? null}
      />
    </>
  );
}

export default function SpectatorPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ joinTeam?: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-[1440px] px-6 py-12 text-sm text-arena-muted">
          Loading live tournament bracket...
        </div>
      }
    >
      <SpectatorLoader params={params} searchParams={searchParams} />
    </Suspense>
  );
}
