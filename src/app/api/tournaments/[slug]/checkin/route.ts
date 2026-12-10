import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { handleApiError } from "@/lib/api-response";
import { extractAdminToken, toggleTeamCheckIn } from "@/lib/tournament-service";

const checkinSchema = z.object({
  teamId: z.string().min(1),
  checkedIn: z.boolean(),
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
    const parsed = checkinSchema.parse(body);
    const snapshot = await toggleTeamCheckIn({
      slug,
      teamId: parsed.teamId,
      checkedIn: parsed.checkedIn,
      adminToken: token,
      user,
    });
    return NextResponse.json(snapshot);
  } catch (err) {
    return handleApiError(err);
  }
}
