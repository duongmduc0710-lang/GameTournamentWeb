import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { TournamentConsole } from "@/components/TournamentConsole";
import { getTournamentSnapshot, ServiceError } from "@/lib/tournament-service";

async function SpectatorLoader({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  await connection();
  const { slug } = await params;

  let snapshot;
  try {
    snapshot = await getTournamentSnapshot(slug, null);
  } catch (err) {
    if (err instanceof ServiceError && err.status === 404) {
      notFound();
    }
    throw err;
  }

  return <TournamentConsole initialSnapshot={snapshot} mode="spectator" />;
}

export default function SpectatorPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-[1440px] px-6 py-12 text-sm text-arena-muted">
          Loading live tournament bracket...
        </div>
      }
    >
      <SpectatorLoader params={params} />
    </Suspense>
  );
}
