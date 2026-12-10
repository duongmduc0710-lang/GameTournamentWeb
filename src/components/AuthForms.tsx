"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useI18n } from "./I18nProvider";

interface AuthFormProps {
  mode: "login" | "register";
  discordEnabled: boolean;
  nextPath?: string;
}

export function AuthForms({ mode, discordEnabled, nextPath }: AuthFormProps) {
  const router = useRouter();
  const { t } = useI18n();
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);

    try {
      const endpoint =
        mode === "login" ? "/api/auth/login" : "/api/auth/register";
      const payload =
        mode === "login"
          ? { email, password }
          : { email, username, password };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Authentication failed.");
        return;
      }

      router.push(nextPath || "/dashboard");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-md rounded border border-arena-rule bg-arena-panel p-6">
      <h1 className="font-display-arena text-3xl text-arena-ink">
        {mode === "login" ? t("auth.loginTitle") : t("auth.registerTitle")}
      </h1>
      <p className="mt-1 text-xs text-arena-muted">
        {mode === "login" ? t("auth.loginSub") : t("auth.registerSub")}
      </p>

      {error && (
        <div className="mt-4 rounded border border-danger/50 bg-danger-soft p-3 text-xs text-arena-ink">
          {error}
        </div>
      )}

      {discordEnabled && (
        <div className="mt-4">
          <a
            href="/api/auth/discord"
            className="flex w-full items-center justify-center rounded border border-arena-rule-strong bg-arena-card px-4 py-2.5 text-xs font-semibold text-arena-ink hover:bg-arena-elevated"
          >
            {t("auth.discord")}
          </a>
          <div className="my-4 border-t border-arena-rule text-center text-xs text-arena-muted">
            <span className="relative -top-2.5 bg-arena-panel px-2">
              {t("auth.orEmail")}
            </span>
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-4 space-y-4">
        <label className="block text-xs font-medium text-arena-ink-2">
          {t("auth.email")}
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="player@example.com"
            className="mt-1.5 w-full rounded border border-arena-rule bg-arena-card px-3 py-2 text-sm text-arena-ink"
          />
        </label>

        {mode === "register" && (
          <label className="block text-xs font-medium text-arena-ink-2">
            {t("auth.username")}
            <input
              required
              minLength={2}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="AceStriker"
              className="mt-1.5 w-full rounded border border-arena-rule bg-arena-card px-3 py-2 text-sm text-arena-ink"
            />
          </label>
        )}

        <label className="block text-xs font-medium text-arena-ink-2">
          {t("auth.password")}
          <input
            type="password"
            required
            minLength={mode === "register" ? 6 : 1}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={t("auth.passwordHint")}
            className="mt-1.5 w-full rounded border border-arena-rule bg-arena-card px-3 py-2 text-sm text-arena-ink"
          />
        </label>

        <button
          type="submit"
          disabled={busy}
          className="w-full rounded bg-signal px-4 py-2.5 text-sm font-bold text-signal-ink hover:bg-signal-hover disabled:opacity-50"
        >
          {busy
            ? t("auth.wait")
            : mode === "login"
              ? t("auth.loginTitle")
              : t("auth.registerTitle")}
        </button>
      </form>

      <p className="mt-4 text-center text-xs text-arena-muted">
        {mode === "login" ? (
          <>
            {t("auth.needAccount")}{" "}
            <Link href="/register" className="font-semibold text-signal hover:underline">
              {t("nav.createAccount")}
            </Link>
          </>
        ) : (
          <>
            {t("auth.haveAccount")}{" "}
            <Link href="/login" className="font-semibold text-signal hover:underline">
              {t("nav.signIn")}
            </Link>
          </>
        )}
      </p>
    </div>
  );
}
