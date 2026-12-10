import { NextResponse } from "next/server";
import { getCurrentUser, isDiscordOAuthEnabled } from "@/lib/auth";

export async function GET() {
  const user = await getCurrentUser();
  return NextResponse.json({
    user,
    discordEnabled: isDiscordOAuthEnabled(),
  });
}
