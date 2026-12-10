"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { LayoutDashboard, LogIn, LogOut, UserPlus } from "lucide-react";
import type { PublicUser } from "@/lib/auth";

interface TopNavProps {
  user: PublicUser | null;
}

export function TopNav({ user }: TopNavProps) {
  const router = useRouter();

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.refresh();
  }

  return (
    <nav
      aria-label="Primary navigation"
      className="border-b border-arena-rule bg-arena-panel"
    >
      <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <Link
          href="/"
          className="font-display-arena text-xl text-arena-ink hover:text-signal"
        >
          OpenBracket Arena
        </Link>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {user ? (
            <>
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded border border-arena-rule bg-arena-card px-3 py-1.5 font-medium text-arena-ink-2 hover:bg-arena-elevated"
              >
                <LayoutDashboard className="h-3.5 w-3.5 text-signal" />
                Dashboard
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
                Sign out
              </button>
            </>
          ) : (
            <>
              <Link
                href="/login"
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded border border-arena-rule bg-arena-card px-3 py-1.5 font-medium text-arena-ink-2 hover:bg-arena-elevated"
              >
                <LogIn className="h-3.5 w-3.5" />
                Sign in
              </Link>
              <Link
                href="/register"
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded bg-signal px-3 py-1.5 font-bold text-signal-ink hover:bg-signal-hover"
              >
                <UserPlus className="h-3.5 w-3.5" />
                Create account
              </Link>
            </>
          )}
        </div>
      </div>
    </nav>
  );
}
