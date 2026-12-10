import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { AuthForms } from "@/components/AuthForms";
import { TopNav } from "@/components/TopNav";
import { getCurrentUser, isDiscordOAuthEnabled } from "@/lib/auth";

async function RegisterContent({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  await connection();
  const user = await getCurrentUser();
  if (user) {
    redirect("/dashboard");
  }
  const { next } = await searchParams;
  const discordEnabled = isDiscordOAuthEnabled();

  return (
    <>
      <TopNav user={null} />
      <main className="mx-auto flex w-full max-w-[1440px] flex-1 items-center px-4 py-12 sm:px-6">
        <AuthForms
          mode="register"
          discordEnabled={discordEnabled}
          nextPath={next}
        />
      </main>
    </>
  );
}

export default function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="px-6 py-12 text-sm text-arena-muted">Loading...</div>
      }
    >
      <RegisterContent searchParams={searchParams} />
    </Suspense>
  );
}
