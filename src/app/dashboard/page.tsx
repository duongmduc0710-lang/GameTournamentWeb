import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { TopNav } from "@/components/TopNav";
import { getCurrentUser, getUserDashboard } from "@/lib/auth";
import { translate } from "@/lib/i18n";
import { getServerLocale } from "@/lib/i18n-server";

async function DashboardContent() {
  await connection();
  const [user, locale] = await Promise.all([
    getCurrentUser(),
    getServerLocale(),
  ]);
  if (!user) {
    redirect("/login?next=/dashboard");
  }

  const { hosted, joined } = await getUserDashboard(user.id);
  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(locale, key, vars);

  return (
    <>
      <TopNav user={user} />
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-8 sm:px-6">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b-2 border-arena-rule-strong pb-5">
          <div>
            <h1 className="font-display-arena text-4xl text-arena-ink">
              {t("dash.title", { name: user.username })}
            </h1>
            <p className="mt-1 text-xs text-arena-muted">
              {t("dash.subtitle")}
            </p>
          </div>
          <Link
            href="/"
            className="rounded bg-signal px-4 py-2 text-xs font-bold text-signal-ink hover:bg-signal-hover"
          >
            {t("create.heading")}
          </Link>
        </div>

        <div className="grid gap-8 lg:grid-cols-2">
          <section className="space-y-3">
            <h2 className="font-display-arena text-2xl text-arena-ink">
              {t("dash.hosted", { count: hosted.length })}
            </h2>
            {hosted.length === 0 ? (
              <div className="rounded border border-dashed border-arena-rule-strong bg-arena-panel p-6 text-xs text-arena-muted">
                {t("dash.emptyHosted")}
              </div>
            ) : (
              <div className="divide-y divide-arena-rule rounded border border-arena-rule bg-arena-panel">
                {hosted.map((tr) => (
                  <div
                    key={tr.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-arena-ink">
                        {tr.title}
                      </div>
                      <div className="mt-0.5 text-xs text-arena-muted">
                        {tr.gameTitle} ({tr.teamCount}, {t(`format.${tr.formatType}`)})
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <Link
                        href={`/t/${tr.slug}`}
                        className="rounded border border-arena-rule bg-arena-card px-2.5 py-1.5 text-xs text-arena-ink-2 hover:bg-arena-elevated"
                      >
                        {t("dash.spectate")}
                      </Link>
                      <Link
                        href={`/admin/${tr.slug}`}
                        className="rounded bg-signal px-2.5 py-1.5 text-xs font-bold text-signal-ink hover:bg-signal-hover"
                      >
                        {t("dash.adminConsole")}
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-3">
            <h2 className="font-display-arena text-2xl text-arena-ink">
              {t("dash.joined", { count: joined.length })}
            </h2>
            {joined.length === 0 ? (
              <div className="rounded border border-dashed border-arena-rule-strong bg-arena-panel p-6 text-xs text-arena-muted">
                {t("dash.emptyJoined")}
              </div>
            ) : (
              <div className="divide-y divide-arena-rule rounded border border-arena-rule bg-arena-panel">
                {joined.map(({ tournament: tr, team }) => (
                  <div
                    key={tr.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-arena-ink">
                        {tr.title}
                      </div>
                      <div className="mt-0.5 text-xs text-arena-muted">
                        {team ? `${team.name} (#${team.seed})` : ""}
                      </div>
                    </div>
                    <Link
                      href={`/t/${tr.slug}`}
                      className="rounded border border-arena-rule bg-arena-card px-3 py-1.5 text-xs font-medium text-arena-ink-2 hover:bg-arena-elevated"
                    >
                      {t("dash.openBracket")}
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </main>
    </>
  );
}

export default function DashboardPage() {
  return (
    <Suspense
      fallback={
        <div className="px-6 py-12 text-sm text-arena-muted">Loading...</div>
      }
    >
      <DashboardContent />
    </Suspense>
  );
}
