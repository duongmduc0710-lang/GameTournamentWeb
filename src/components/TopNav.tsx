"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { LayoutDashboard, LogIn, LogOut, UserPlus } from "lucide-react";
import type { PublicUser } from "@/lib/auth";
import { useI18n } from "./I18nProvider";
import { LanguageSwitcher } from "./LanguageSwitcher";

interface TopNavProps {
  user: PublicUser | null;
}

export function TopNav({ user }: TopNavProps) {
  const router = useRouter();
  const { t } = useI18n();

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.refresh();
  }

  return (
    <nav
      aria-label="Primary navigation"
      className="border-b border-arena-rule bg-arena-panel"
    >
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <Link
          href="/"
          className="font-display-arena text-xl text-arena-ink hover:text-signal"
        >
          {t("nav.brand")}
        </Link>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <LanguageSwitcher />

          {user ? (
            <>
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded border border-arena-rule bg-arena-card px-3 py-1.5 font-medium text-arena-ink-2 hover:bg-arena-elevated"
              >
                <LayoutDashboard className="h-3.5 w-3.5 text-signal" />
                {t("nav.dashboard")}
              </Link>
              <span className="px-2 font-medium text-arena-ink">
                {user.username}
              </span>
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded border border-arena-rule bg-arena-card px-3 py-1.5 text-arena-muted hover:bg-arena-elevated hover:text-arena-ink"
              >
                <LogOut className="h-3.5 w-3.5" />
                {t("nav.signOut")}
              </button>
            </>
          ) : (
            <>
              <Link
                href="/login"
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded border border-arena-rule bg-arena-card px-3 py-1.5 font-medium text-arena-ink-2 hover:bg-arena-elevated"
              >
                <LogIn className="h-3.5 w-3.5" />
                {t("nav.signIn")}
              </Link>
              <Link
                href="/register"
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded bg-signal px-3 py-1.5 font-bold text-signal-ink hover:bg-signal-hover"
              >
                <UserPlus className="h-3.5 w-3.5" />
                {t("nav.createAccount")}
              </Link>
            </>
          )}
        </div>
      </div>
    </nav>
  );
}
