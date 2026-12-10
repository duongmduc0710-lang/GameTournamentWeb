import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { handleApiError } from "@/lib/api-response";
import {
  advanceFfaTopTeamsAction,
  extractAdminToken,
  generateFfaLobbiesAction,
  upsertFfaGameScoresAction,
} from "@/lib/tournament-service";

const ffaSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("generate"),
    teamsPerLobby: z.coerce.number().int().min(2).max(40),
    gamesCount: z.coerce.number().int().min(1).max(16),
    pointsPerKill: z.coerce.number().int().min(0).max(20),
    placementPoints: z.record(z.string(), z.coerce.number().int().min(0)).optional(),
    stageName: z.string().max(60).optional(),
  }),
  z.object({
    action: z.literal("save_scores"),
    lobbyId: z.string().min(1),
    gameNumber: z.coerce.number().int().min(1).max(16),
    entries: z.array(
      z.object({
        teamId: z.string().min(1),
        placement: z.coerce.number().int().min(0).max(100),
        kills: z.coerce.number().int().min(0).max(200),
      }),
    ),
  }),
  z.object({
    action: z.literal("advance"),
    sourceStageId: z.string().min(1),
    topPerLobby: z.coerce.number().int().min(1).max(32),
    targetFormat: z.enum([
      "ffa_lobbies",
      "single_elimination",
      "double_elimination",
    ]),
    gamesCount: z.coerce.number().int().min(1).max(16).optional(),
    bestOf: z.coerce.number().int().min(1).max(9).optional(),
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
    const parsed = ffaSchema.parse(body);

    if (parsed.action === "generate") {
      const numericMap: Record<number, number> | undefined =
        parsed.placementPoints
          ? Object.fromEntries(
              Object.entries(parsed.placementPoints).map(([k, v]) => [
                Number(k),
                v,
              ]),
            )
          : undefined;
      const snapshot = await generateFfaLobbiesAction({
        slug,
        token,
        userId: user?.id,
        currentUser: user,
        teamsPerLobby: parsed.teamsPerLobby,
        gamesCount: parsed.gamesCount,
        pointsPerKill: parsed.pointsPerKill,
        placementPoints: numericMap,
        stageName: parsed.stageName,
      });
      return NextResponse.json(snapshot);
    }

    if (parsed.action === "save_scores") {
      const snapshot = await upsertFfaGameScoresAction({
        slug,
        token,
        userId: user?.id,
        currentUser: user,
        lobbyId: parsed.lobbyId,
        gameNumber: parsed.gameNumber,
        entries: parsed.entries,
      });
      return NextResponse.json(snapshot);
    }

    const snapshot = await advanceFfaTopTeamsAction({
      slug,
      token,
      userId: user?.id,
      currentUser: user,
      sourceStageId: parsed.sourceStageId,
      topPerLobby: parsed.topPerLobby,
      targetFormat: parsed.targetFormat,
      gamesCount: parsed.gamesCount,
      bestOf: parsed.bestOf,
    });
    return NextResponse.json(snapshot);
  } catch (err) {
    return handleApiError(err);
  }
}
