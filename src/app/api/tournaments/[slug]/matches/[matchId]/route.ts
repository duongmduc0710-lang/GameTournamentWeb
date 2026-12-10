import { NextResponse } from "next/server";
import { z } from "zod";
import { MATCH_STATUSES } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { handleApiError } from "@/lib/api-response";
import { extractAdminToken, mutateMatchAction } from "@/lib/tournament-service";

const matchMutationSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("update_score"),
    sideAScore: z.coerce.number().int().min(0).max(99),
    sideBScore: z.coerce.number().int().min(0).max(99),
    status: z.enum(MATCH_STATUSES).optional(),
    overrideWinnerSide: z.enum(["A", "B"]).nullable().optional(),
    forceCascade: z.boolean().optional(),
    games: z
      .array(
        z.object({
          gameNumber: z.coerce.number().int().min(1),
          mapOrMode: z.string().max(64).optional(),
          sideAPoints: z.coerce.number().int().min(0).default(0),
          sideBPoints: z.coerce.number().int().min(0).default(0),
          winnerSide: z.enum(["A", "B", "draw"]).nullable(),
          notes: z.string().max(240).optional(),
        }),
      )
      .optional(),
  }),
  z.object({
    action: z.literal("update_rules"),
    bestOf: z.coerce.number().int().min(1).max(9),
    ruleOverride: z.string().max(500).nullable(),
    code: z.string().min(1).max(24).optional(),
    scheduledAt: z.string().nullable().optional(),
  }),
  z.object({
    action: z.literal("reroute"),
    branch: z.enum(["winner", "loser"]),
    nextMatchId: z.string().nullable(),
    nextSlot: z.enum(["A", "B"]).nullable(),
    forceCascade: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("assign_slot"),
    slot: z.enum(["A", "B"]),
    teamId: z.string().nullable(),
  }),
  z.object({
    action: z.literal("swap_sides"),
  }),
  z.object({
    action: z.literal("reset_match"),
    forceCascade: z.boolean().optional(),
  }),
]);

export async function PATCH(
  request: Request,
  context: { params: Promise<{ slug: string; matchId: string }> },
) {
  try {
    const { slug, matchId } = await context.params;
    const token = extractAdminToken(request);
    const user = await getCurrentUser();
    const body = await request.json();
    const parsed = matchMutationSchema.parse(body);
    const snapshot = await mutateMatchAction({
      slug,
      token,
      userId: user?.id,
      currentUser: user,
      matchId,
      payload: parsed,
    });
    return NextResponse.json(snapshot);
  } catch (err) {
    return handleApiError(err);
  }
}
