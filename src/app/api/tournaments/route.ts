import { NextResponse } from "next/server";
import { z } from "zod";
import { FORMAT_TYPES } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { handleApiError } from "@/lib/api-response";
import {
  createTournament,
  listPublicTournaments,
} from "@/lib/tournament-service";

const createSchema = z.object({
  title: z.string().min(2).max(120),
  gameTitle: z.string().min(1).max(80),
  description: z.string().max(1000).optional(),
  teamCount: z.coerce.number().int().min(2).max(128),
  playersPerTeam: z.coerce.number().int().min(1).max(12),
  subsPerTeam: z.coerce.number().int().min(0).max(6).default(0),
  defaultBestOf: z.coerce.number().int().min(1).max(9).default(3),
  formatType: z.enum(FORMAT_TYPES),
  timezone: z.string().min(1).max(64).default("UTC"),
  startsAt: z.string().nullable().optional(),
  rulesText: z.string().max(8000).optional(),
  registrationOpen: z.boolean().optional(),
  allowSelfReport: z.boolean().optional(),
});

export async function GET() {
  try {
    const items = await listPublicTournaments();
    return NextResponse.json({ tournaments: items });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const parsed = createSchema.parse(body);
    const user = await getCurrentUser();
    const { snapshot, adminToken } = await createTournament({
      ...parsed,
      ownerUserId: user?.id ?? null,
    });
    const slug = snapshot.tournament.slug;
    return NextResponse.json(
      {
        snapshot,
        adminToken,
        spectatorPath: `/t/${slug}`,
        adminPath: user
          ? `/admin/${slug}`
          : `/admin/${slug}?token=${encodeURIComponent(adminToken)}`,
      },
      { status: 201 },
    );
  } catch (err) {
    return handleApiError(err);
  }
}
