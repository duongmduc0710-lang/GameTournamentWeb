import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { handleApiError } from "@/lib/api-response";
import {
  joinTeamByInviteCode,
  joinTournamentAsCaptain,
  ServiceError,
} from "@/lib/tournament-service";

const joinSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("create_team"),
    name: z.string().min(1).max(80),
    tag: z.string().max(10).optional(),
    members: z
      .array(
        z.object({
          slotIndex: z.coerce.number().int().min(1),
          role: z.enum(["starter", "sub"]),
          gamerTag: z.string().max(80),
        }),
      )
      .optional(),
  }),
  z.object({
    mode: z.literal("join_code"),
    inviteCode: z.string().min(4).max(24),
    gamerTag: z.string().max(80).optional(),
  }),
]);

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      throw new ServiceError("Sign in to join this tournament.", 401);
    }
    const { slug } = await context.params;
    const body = await request.json();
    const parsed = joinSchema.parse(body);

    if (parsed.mode === "create_team") {
      const snapshot = await joinTournamentAsCaptain({
        slug,
        user,
        name: parsed.name,
        tag: parsed.tag,
        members: parsed.members,
      });
      return NextResponse.json(snapshot, { status: 201 });
    }

    const snapshot = await joinTeamByInviteCode({
      slug,
      user,
      inviteCode: parsed.inviteCode,
      gamerTag: parsed.gamerTag,
    });
    return NextResponse.json(snapshot);
  } catch (err) {
    return handleApiError(err);
  }
}
