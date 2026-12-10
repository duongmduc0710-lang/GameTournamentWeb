import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { handleApiError } from "@/lib/api-response";
import {
  buildRosterCsvTemplate,
  buildRosterXlsxTemplate,
} from "@/lib/roster-io";
import {
  extractAdminToken,
  requireAdminTournament,
} from "@/lib/tournament-service";

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await context.params;
    const token = extractAdminToken(request);
    const user = await getCurrentUser();
    const t = await requireAdminTournament(slug, token, user?.id);

    const url = new URL(request.url);
    const format = url.searchParams.get("format") === "csv" ? "csv" : "xlsx";
    const config = {
      title: t.title,
      teamCount: t.teamCount,
      playersPerTeam: t.playersPerTeam,
      subsPerTeam: t.subsPerTeam,
    };

    const safeBase = `${slug}-${t.teamCount}teams-${t.playersPerTeam}v${t.playersPerTeam}-template`;

    if (format === "csv") {
      const csv = buildRosterCsvTemplate(config);
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${safeBase}.csv"`,
        },
      });
    }

    const buffer = await buildRosterXlsxTemplate(config);
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${safeBase}.xlsx"`,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
