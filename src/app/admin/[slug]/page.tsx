import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { TopNav } from "@/components/TopNav";
import { TournamentConsole } from "@/components/TournamentConsole";
import { getCurrentUser } from "@/lib/auth";
import { getTournamentSnapshot, ServiceError } from "@/lib/tournament-service";

async function AdminLoader({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ token?: string }>;
}) {
  await connection();
  const { slug } = await params;
  const { token } = await searchParams;
  const user = await getCurrentUser();

  let snapshot;
  try {
    snapshot = await getTournamentSnapshot(slug, token ?? null, user);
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
        mode="admin"
        initialToken={token ?? null}
      />
    </>
  );
}

export default function AdminTournamentPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ token?: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-[1440px] px-6 py-12 text-sm text-arena-muted">
          Loading tournament admin console...
        </div>
      }
    >
      <AdminLoader params={params} searchParams={searchParams} />
    </Suspense>
  );
}
