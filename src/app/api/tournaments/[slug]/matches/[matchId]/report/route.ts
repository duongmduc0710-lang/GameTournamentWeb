import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { handleApiError } from "@/lib/api-response";
import {
  ServiceError,
  submitCaptainMatchReport,
} from "@/lib/tournament-service";

const reportSchema = z.object({
  sideAScore: z.coerce.number().int().min(0).max(99),
  sideBScore: z.coerce.number().int().min(0).max(99),
  proofNote: z.string().max(400).optional(),
  dispute: z.boolean().optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string; matchId: string }> },
) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      throw new ServiceError("Sign in to submit a match score report.", 401);
    }
    const { slug, matchId } = await context.params;
    const body = await request.json();
    const parsed = reportSchema.parse(body);
    const snapshot = await submitCaptainMatchReport({
      slug,
      matchId,
      user,
      ...parsed,
    });
    return NextResponse.json(snapshot);
  } catch (err) {
    return handleApiError(err);
  }
}
