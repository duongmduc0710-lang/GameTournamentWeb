import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  isDiscordOAuthEnabled,
  SESSION_COOKIE_NAME,
  upsertDiscordUser,
} from "@/lib/auth";

export async function GET(request: Request) {
  const reqUrl = new URL(request.url);
  if (!isDiscordOAuthEnabled()) {
    return NextResponse.redirect(new URL("/login?error=discord_disabled", reqUrl.origin));
  }

  const code = reqUrl.searchParams.get("code");
  const state = reqUrl.searchParams.get("state");
  const cookieStore = await cookies();
  const savedState = cookieStore.get("ob_discord_state")?.value;

  if (!code || !state || !savedState || state !== savedState) {
    return NextResponse.redirect(new URL("/login?error=discord_state", reqUrl.origin));
  }

  const redirectUri = `${reqUrl.origin}/api/auth/discord/callback`;
  const tokenRes = await fetch("https://discord.com/api/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.DISCORD_CLIENT_ID!,
      client_secret: process.env.DISCORD_CLIENT_SECRET!,
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
    }),
  });

  if (!tokenRes.ok) {
    return NextResponse.redirect(new URL("/login?error=discord_token", reqUrl.origin));
  }

  const tokenData = (await tokenRes.json()) as { access_token?: string };
  if (!tokenData.access_token) {
    return NextResponse.redirect(new URL("/login?error=discord_token", reqUrl.origin));
  }

  const userRes = await fetch("https://discord.com/api/users/@me", {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  if (!userRes.ok) {
    return NextResponse.redirect(new URL("/login?error=discord_user", reqUrl.origin));
  }

  const discordUser = (await userRes.json()) as {
    id: string;
    username: string;
    global_name?: string | null;
    email?: string | null;
    avatar?: string | null;
  };

  const avatarUrl = discordUser.avatar
    ? `https://cdn.discordapp.com/avatars/${discordUser.id}/${discordUser.avatar}.png`
    : "";
  const email =
    discordUser.email ?? `${discordUser.id}@users.discord.invalid`;

  const { sessionToken, expiresAt } = await upsertDiscordUser({
    discordId: discordUser.id,
    email,
    username: discordUser.global_name ?? discordUser.username,
    avatarUrl,
  });

  const response = NextResponse.redirect(new URL("/dashboard", reqUrl.origin));
  response.cookies.set("ob_discord_state", "", { path: "/", maxAge: 0 });
  response.cookies.set(SESSION_COOKIE_NAME, sessionToken, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    expires: new Date(expiresAt),
  });
  return response;
}
