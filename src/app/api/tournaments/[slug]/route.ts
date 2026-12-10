import { NextResponse } from "next/server";
import { z } from "zod";
import { FORMAT_TYPES, TOURNAMENT_STATUSES } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { handleApiError } from "@/lib/api-response";
import {
  extractAdminToken,
  getTournamentSnapshot,
  updateTournamentConfig,
} from "@/lib/tournament-service";

const patchSchema = z.object({
  title: z.string().min(2).max(120).optional(),
  gameTitle: z.string().min(1).max(80).optional(),
  description: z.string().max(1000).optional(),
  teamCount: z.coerce.number().int().min(2).max(128).optional(),
  playersPerTeam: z.coerce.number().int().min(1).max(12).optional(),
  subsPerTeam: z.coerce.number().int().min(0).max(6).optional(),
  defaultBestOf: z.coerce.number().int().min(1).max(9).optional(),
  formatType: z.enum(FORMAT_TYPES).optional(),
  timezone: z.string().min(1).max(64).optional(),
  startsAt: z.string().nullable().optional(),
  rulesText: z.string().max(8000).optional(),
  registrationOpen: z.boolean().optional(),
  checkInOpen: z.boolean().optional(),
  allowSelfReport: z.boolean().optional(),
  status: z.enum(TOURNAMENT_STATUSES).optional(),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await context.params;
    const token = extractAdminToken(request);
    const user = await getCurrentUser();
    const snapshot = await getTournamentSnapshot(slug, token, user);
    return NextResponse.json(snapshot);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await context.params;
    const token = extractAdminToken(request);
    const user = await getCurrentUser();
    const body = await request.json();
    const parsed = patchSchema.parse(body);
    const snapshot = await updateTournamentConfig(
      slug,
      token,
      parsed,
      user?.id,
      user,
    );
    return NextResponse.json(snapshot);
  } catch (err) {
    return handleApiError(err);
  }
}
