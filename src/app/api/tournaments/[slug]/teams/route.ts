import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { handleApiError } from "@/lib/api-response";
import {
  addOrUpdateSingleTeam,
  deleteTeam,
  extractAdminToken,
} from "@/lib/tournament-service";

const upsertTeamSchema = z.object({
  teamId: z.string().optional(),
  seed: z.coerce.number().int().min(1),
  name: z.string().min(1).max(80),
  tag: z.string().max(10).default(""),
  members: z
    .array(
      z.object({
        slotIndex: z.coerce.number().int().min(1),
        role: z.enum(["starter", "sub"]),
        gamerTag: z.string().max(80),
      }),
    )
    .default([]),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await context.params;
    const token = extractAdminToken(request);
    const user = await getCurrentUser();
    const body = await request.json();
    const parsed = upsertTeamSchema.parse(body);
    const snapshot = await addOrUpdateSingleTeam({
      slug,
      token,
      userId: user?.id,
      currentUser: user,
      ...parsed,
    });
    return NextResponse.json(snapshot);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await context.params;
    const token = extractAdminToken(request);
    const user = await getCurrentUser();
    const url = new URL(request.url);
    const teamId = url.searchParams.get("teamId") ?? "";
    const snapshot = await deleteTeam(slug, token, teamId, user?.id, user);
    return NextResponse.json(snapshot);
  } catch (err) {
    return handleApiError(err);
  }
}
