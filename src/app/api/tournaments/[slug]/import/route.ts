import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { handleApiError } from "@/lib/api-response";
import {
  normalizeGoogleSheetsCsvUrl,
  parseCsvMatrix,
  parseXlsxMatrix,
  validateRosterMatrix,
} from "@/lib/roster-io";
import {
  extractAdminToken,
  replaceImportedTeams,
  requireAdminTournament,
  ServiceError,
} from "@/lib/tournament-service";

const jsonCommitSchema = z.object({
  mode: z.enum(["preview", "commit"]).default("preview"),
  importBehavior: z.enum(["replace", "append"]).default("replace"),
  googleSheetUrl: z.string().optional(),
  teams: z
    .array(
      z.object({
        seed: z.coerce.number().int().min(1),
        name: z.string().min(1).max(80),
        tag: z.string().max(10).default(""),
        members: z.array(
          z.object({
            slotIndex: z.coerce.number().int().min(1),
            role: z.enum(["starter", "sub"]),
            gamerTag: z.string().min(1).max(80),
          }),
        ),
      }),
    )
    .optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await context.params;
    const token = extractAdminToken(request);
    const user = await getCurrentUser();
    const t = await requireAdminTournament(slug, token, user?.id);

    const config = {
      title: t.title,
      teamCount: t.teamCount,
      playersPerTeam: t.playersPerTeam,
      subsPerTeam: t.subsPerTeam,
    };

    const contentType = request.headers.get("content-type") ?? "";

    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const file = formData.get("file");
      const mode = formData.get("mode") === "commit" ? "commit" : "preview";
      const importBehavior =
        formData.get("importBehavior") === "append" ? "append" : "replace";

      if (!(file instanceof File)) {
        throw new ServiceError("Please attach a .csv or .xlsx file.", 400);
      }

      const fileName = file.name.toLowerCase();
      const arrayBuf = await file.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);

      const matrix = fileName.endsWith(".csv")
        ? parseCsvMatrix(buffer.toString("utf-8"))
        : await parseXlsxMatrix(buffer);

      const preview = validateRosterMatrix(matrix, config);

      if (mode === "preview") {
        return NextResponse.json({ preview, sourceLabel: file.name });
      }

      if (
        preview.globalErrors.length > 0 ||
        preview.teams.some((tm) => tm.errors.length > 0)
      ) {
        return NextResponse.json(
          { error: "Fix validation errors before importing.", preview },
          { status: 400 },
        );
      }

      const snapshot = await replaceImportedTeams({
        slug,
        token,
        userId: user?.id,
        currentUser: user,
        importedTeams: preview.teams,
        sourceLabel: file.name,
        importBehavior,
      });
      return NextResponse.json({ snapshot, preview });
    }

    const body = await request.json();
    const parsed = jsonCommitSchema.parse(body);

    if (parsed.teams && parsed.mode === "commit") {
      const snapshot = await replaceImportedTeams({
        slug,
        token,
        userId: user?.id,
        currentUser: user,
        importedTeams: parsed.teams,
        sourceLabel: "Verified Import Preview",
        importBehavior: parsed.importBehavior,
      });
      return NextResponse.json({ snapshot });
    }

    if (parsed.googleSheetUrl) {
      const csvUrl = normalizeGoogleSheetsCsvUrl(parsed.googleSheetUrl);
      const res = await fetch(csvUrl, {
        headers: { Accept: "text/csv" },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) {
        throw new ServiceError(
          `Could not fetch Google Sheet (HTTP ${res.status}). Make sure sharing is set to "Anyone with the link can view".`,
          400,
        );
      }
      const csvText = await res.text();
      const matrix = parseCsvMatrix(csvText);
      const preview = validateRosterMatrix(matrix, config);

      if (parsed.mode === "preview") {
        return NextResponse.json({ preview, sourceLabel: "Google Sheets" });
      }

      if (
        preview.globalErrors.length > 0 ||
        preview.teams.some((tm) => tm.errors.length > 0)
      ) {
        return NextResponse.json(
          { error: "Fix validation errors before importing.", preview },
          { status: 400 },
        );
      }

      const snapshot = await replaceImportedTeams({
        slug,
        token,
        userId: user?.id,
        currentUser: user,
        importedTeams: preview.teams,
        sourceLabel: "Google Sheets",
        importBehavior: parsed.importBehavior,
      });
      return NextResponse.json({ snapshot, preview });
    }

    throw new ServiceError(
      "Provide a .csv/.xlsx file, a Google Sheets URL, or validated teams.",
      400,
    );
  } catch (err) {
    return handleApiError(err);
  }
}
