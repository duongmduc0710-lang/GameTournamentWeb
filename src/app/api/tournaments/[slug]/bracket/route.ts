import { NextResponse } from "next/server";
import { z } from "zod";
import { BRACKET_SECTIONS, FORMAT_TYPES } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { handleApiError } from "@/lib/api-response";
import {
  addCustomMatchAction,
  bulkUpdateRoundBestOfAction,
  deleteMatchNodeAction,
  extractAdminToken,
  generateBracketAction,
  generateNextSwissRoundAction,
  swapSlotsAcrossMatchesAction,
} from "@/lib/tournament-service";

const bracketActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("generate"),
    formatType: z.enum(FORMAT_TYPES).optional(),
    bestOf: z.coerce.number().int().min(1).max(9).optional(),
    finalsBestOf: z.coerce.number().int().min(1).max(9).optional(),
    checkedInOnly: z.boolean().optional(),
    shuffleSeeds: z.boolean().optional(),
    includeThirdPlace: z.boolean().optional(),
    grandFinalsReset: z.boolean().optional(),
    doubleRoundRobin: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("next_swiss_round"),
  }),
  z.object({
    action: z.literal("add_match"),
    code: z.string().min(1).max(24),
    round: z.coerce.number().int().min(1).max(32),
    bracketSection: z.enum(BRACKET_SECTIONS).default("custom"),
    bestOf: z.coerce.number().int().min(1).max(9).default(3),
  }),
  z.object({
    action: z.literal("swap_across"),
    matchAId: z.string().min(1),
    slotA: z.enum(["A", "B"]),
    matchBId: z.string().min(1),
    slotB: z.enum(["A", "B"]),
  }),
  z.object({
    action: z.literal("bulk_round_bestof"),
    stageId: z.string().min(1),
    bracketSection: z.enum(BRACKET_SECTIONS),
    round: z.coerce.number().int().min(1).max(32),
    bestOf: z.coerce.number().int().min(1).max(9),
  }),
  z.object({
    action: z.literal("delete_match"),
    matchId: z.string().min(1),
    forceCascade: z.boolean().optional(),
  }),
]);

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await context.params;
    const token = extractAdminToken(request);
    const user = await getCurrentUser();
    const body = await request.json();
    const parsed = bracketActionSchema.parse(body);

    if (parsed.action === "generate") {
      const snapshot = await generateBracketAction({
        slug,
        token,
        userId: user?.id,
        currentUser: user,
        formatType: parsed.formatType,
        bestOf: parsed.bestOf,
        finalsBestOf: parsed.finalsBestOf,
        checkedInOnly: parsed.checkedInOnly,
        shuffleSeeds: parsed.shuffleSeeds,
        includeThirdPlace: parsed.includeThirdPlace,
        grandFinalsReset: parsed.grandFinalsReset,
        doubleRoundRobin: parsed.doubleRoundRobin,
      });
      return NextResponse.json(snapshot);
    }

    if (parsed.action === "next_swiss_round") {
      const snapshot = await generateNextSwissRoundAction(
        slug,
        token,
        user?.id,
        user,
      );
      return NextResponse.json(snapshot);
    }

    if (parsed.action === "swap_across") {
      const snapshot = await swapSlotsAcrossMatchesAction({
        slug,
        token,
        userId: user?.id,
        currentUser: user,
        matchAId: parsed.matchAId,
        slotA: parsed.slotA,
        matchBId: parsed.matchBId,
        slotB: parsed.slotB,
      });
      return NextResponse.json(snapshot);
    }

    if (parsed.action === "bulk_round_bestof") {
      const snapshot = await bulkUpdateRoundBestOfAction({
        slug,
        token,
        userId: user?.id,
        currentUser: user,
        stageId: parsed.stageId,
        bracketSection: parsed.bracketSection,
        round: parsed.round,
        bestOf: parsed.bestOf,
      });
      return NextResponse.json(snapshot);
    }

    if (parsed.action === "delete_match") {
      const snapshot = await deleteMatchNodeAction({
        slug,
        token,
        userId: user?.id,
        currentUser: user,
        matchId: parsed.matchId,
        forceCascade: parsed.forceCascade,
      });
      return NextResponse.json(snapshot);
    }

    const snapshot = await addCustomMatchAction({
      slug,
      token,
      userId: user?.id,
      currentUser: user,
      code: parsed.code,
      round: parsed.round,
      bracketSection: parsed.bracketSection,
      bestOf: parsed.bestOf,
    });
    return NextResponse.json(snapshot);
  } catch (err) {
    return handleApiError(err);
  }
}
