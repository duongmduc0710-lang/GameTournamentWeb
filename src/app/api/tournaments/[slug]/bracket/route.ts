import { NextResponse } from "next/server";
import { z } from "zod";
import { BRACKET_SECTIONS, FORMAT_TYPES } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { handleApiError } from "@/lib/api-response";
import {
  addCustomMatchAction,
  extractAdminToken,
  generateBracketAction,
  generateNextSwissRoundAction,
} from "@/lib/tournament-service";

const bracketActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("generate"),
    formatType: z.enum(FORMAT_TYPES).optional(),
    bestOf: z.coerce.number().int().min(1).max(9).optional(),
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
