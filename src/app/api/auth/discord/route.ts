import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { isDiscordOAuthEnabled } from "@/lib/auth";

export async function GET(request: Request) {
  if (!isDiscordOAuthEnabled()) {
    return NextResponse.redirect(new URL("/login?error=discord_disabled", request.url));
  }

  const reqUrl = new URL(request.url);
  const redirectUri = `${reqUrl.origin}/api/auth/discord/callback`;
  const state = crypto.randomBytes(16).toString("hex");

  const authorizeUrl = new URL("https://discord.com/api/oauth2/authorize");
  authorizeUrl.searchParams.set("client_id", process.env.DISCORD_CLIENT_ID!);
  authorizeUrl.searchParams.set("redirect_uri", redirectUri);
  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("scope", "identify email");
  authorizeUrl.searchParams.set("state", state);

  const response = NextResponse.redirect(authorizeUrl);
  response.cookies.set("ob_discord_state", state, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 300,
  });
  return response;
}
