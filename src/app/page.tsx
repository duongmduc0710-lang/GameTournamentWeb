import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { CreateTournamentForm } from "@/components/CreateTournamentForm";
import { TopNav } from "@/components/TopNav";
import { getCurrentUser } from "@/lib/auth";
import { translate } from "@/lib/i18n";
import { getServerLocale } from "@/lib/i18n-server";
import { listPublicTournaments } from "@/lib/tournament-service";

async function NavLoader() {
  await connection();
  const user = await getCurrentUser();
  return <TopNav user={user} />;
}

async function HeroSection() {
  await connection();
  const locale = await getServerLocale();
  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(locale, key, vars);

  return (
    <header className="mb-8 flex flex-col justify-between gap-5 border-b-2 border-arena-rule-strong pb-6 lg:flex-row lg:items-end">
      <div className="max-w-2xl space-y-2">
        <h1 className="font-display-arena break-words min-w-0 text-4xl text-arena-ink sm:text-5xl">
          {t("home.title")}
        </h1>
        <p className="text-sm leading-relaxed text-arena-ink-2">
          {t("home.subtitle")}
        </p>
      </div>

      <dl className="grid grid-cols-2 gap-6 border-t border-arena-rule pt-4 text-xs sm:grid-cols-4 lg:border-t-0 lg:pt-0">
        <div>
          <dt className="text-arena-muted">{t("home.spec.licenseLabel")}</dt>
          <dd className="mt-0.5 font-semibold text-arena-ink">
            {t("home.spec.licenseVal")}
          </dd>
        </div>
        <div>
          <dt className="text-arena-muted">{t("home.spec.templatesLabel")}</dt>
          <dd className="mt-0.5 font-semibold text-arena-ink">
            {t("home.spec.templatesVal")}
          </dd>
        </div>
        <div>
          <dt className="text-arena-muted">{t("home.spec.formatsLabel")}</dt>
          <dd className="mt-0.5 font-semibold text-arena-ink">
            {t("home.spec.formatsVal")}
          </dd>
        </div>
        <div>
          <dt className="text-arena-muted">{t("home.spec.updatesLabel")}</dt>
          <dd className="mt-0.5 font-semibold text-live">
            {t("home.spec.updatesVal")}
          </dd>
        </div>
      </dl>
    </header>
  );
}

async function RecentTournamentsList() {
  await connection();
  const [items, locale] = await Promise.all([
    listPublicTournaments(),
    getServerLocale(),
  ]);
  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(locale, key, vars);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between border-b border-arena-rule pb-2">
        <h2 className="font-display-arena text-2xl text-arena-ink">
          {t("home.recentHeading")}
        </h2>
        <span className="text-xs text-arena-muted">{t("home.recentSub")}</span>
      </div>

      {items.length === 0 ? (
        <div className="rounded border border-dashed border-arena-rule-strong bg-arena-panel p-6 text-center text-xs text-arena-muted">
          {t("home.emptyTournaments")}
        </div>
      ) : (
        <div className="divide-y divide-arena-rule rounded border border-arena-rule bg-arena-panel">
          {items.map((item) => (
            <Link
              key={item.id}
              href={`/t/${item.slug}`}
              className="flex items-center justify-between gap-4 px-4 py-3.5 transition-colors hover:bg-arena-card"
            >
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-arena-ink">
                  {item.title}
                </div>
                <div className="mt-1 flex flex-wrap gap-3 text-xs text-arena-muted">
                  <span>{item.gameTitle}</span>
                  <span className="font-mono">
                    {t("home.teamsCount", {
                      count: item.teamCount,
                      size: item.playersPerTeam,
                    })}
                  </span>
                  <span>{t(`format.${item.formatType}`)}</span>
                  {item.registrationOpen && (
                    <span className="text-live">{t("home.registrationOpen")}</span>
                  )}
                </div>
              </div>
              <span className="shrink-0 rounded border border-arena-rule bg-arena-card px-2 py-0.5 text-xs font-medium text-signal">
                {item.status}
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export default function HomePage() {
  return (
    <>
      <Suspense
        fallback={
          <div className="h-14 border-b border-arena-rule bg-arena-panel" />
        }
      >
        <NavLoader />
      </Suspense>

      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-8 sm:px-6">
        <Suspense
          fallback={<div className="mb-8 h-28 border-b-2 border-arena-rule-strong" />}
        >
          <HeroSection />
        </Suspense>

        <div className="grid gap-8 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <CreateTournamentForm />
          </div>

          <div className="lg:col-span-5">
            <Suspense
              fallback={
                <div className="rounded border border-arena-rule bg-arena-panel p-6 text-xs text-arena-muted">
                  Loading...
                </div>
              }
            >
              <RecentTournamentsList />
            </Suspense>
          </div>
        </div>
      </main>
    </>
  );
}
