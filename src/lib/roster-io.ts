import ExcelJS from "exceljs";

export interface TemplateConfig {
  title: string;
  teamCount: number;
  playersPerTeam: number;
  subsPerTeam: number;
}

export interface ParsedRosterMember {
  slotIndex: number;
  role: "starter" | "sub";
  gamerTag: string;
}

export interface ParsedRosterTeam {
  rowNumber: number;
  seed: number;
  name: string;
  tag: string;
  members: ParsedRosterMember[];
  warnings: string[];
  errors: string[];
}

export interface RosterImportPreview {
  teams: ParsedRosterTeam[];
  globalErrors: string[];
  globalWarnings: string[];
  validCount: number;
  totalRows: number;
}

export function getTemplateHeaders(config: TemplateConfig): string[] {
  const headers = ["Seed", "Team Name", "Tag"];
  for (let i = 1; i <= config.playersPerTeam; i++) {
    headers.push(`Player ${i}`);
  }
  for (let s = 1; s <= config.subsPerTeam; s++) {
    headers.push(`Sub ${s}`);
  }
  return headers;
}

function escapeCsvCell(val: string | number): string {
  const str = String(val ?? "");
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildRosterCsvTemplate(config: TemplateConfig): string {
  const headers = getTemplateHeaders(config);
  const lines: string[] = [headers.map(escapeCsvCell).join(",")];
  for (let i = 1; i <= config.teamCount; i++) {
    const row: (string | number)[] = [i, "", ""];
    for (let p = 0; p < config.playersPerTeam + config.subsPerTeam; p++) {
      row.push("");
    }
    lines.push(row.map(escapeCsvCell).join(","));
  }
  return lines.join("\r\n");
}

export async function buildRosterXlsxTemplate(
  config: TemplateConfig,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "OpenBracket";
  workbook.created = new Date();

  const sheet = workbook.addWorksheet("Roster", {
    views: [{ state: "frozen", ySplit: 1 }],
  });

  const headers = getTemplateHeaders(config);
  const headerRow = sheet.addRow(headers);
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF0F172A" },
  };
  headerRow.height = 24;
  headerRow.alignment = { vertical: "middle", horizontal: "left" };

  for (let i = 1; i <= config.teamCount; i++) {
    const values: (string | number)[] = [i, "", ""];
    for (let p = 0; p < config.playersPerTeam + config.subsPerTeam; p++) {
      values.push("");
    }
    sheet.addRow(values);
  }

  sheet.columns.forEach((col, idx) => {
    col.width = idx === 0 ? 8 : idx === 1 ? 24 : idx === 2 ? 10 : 18;
  });

  const guide = workbook.addWorksheet("Instructions");
  guide.addRow(["Tournament", config.title]);
  guide.addRow(["Configured Max Teams", config.teamCount]);
  guide.addRow(["Starters Per Team", config.playersPerTeam]);
  guide.addRow(["Substitutes Per Team", config.subsPerTeam]);
  guide.addRow([]);
  guide.addRow([
    "How to import:",
    "1. Fill in the 'Roster' sheet (do not rename the column headers).",
  ]);
  guide.addRow([
    "",
    "2. Save as .xlsx or .csv and upload it back, or paste a public Google Sheets link.",
  ]);
  guide.getColumn(1).width = 24;
  guide.getColumn(2).width = 64;

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

/**
 * RFC-4180 style CSV parser handling quoted fields, escaped quotes, CRLF/LF.
 */
export function parseCsvMatrix(text: string): string[][] {
  const cleaned = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field.trim());
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && cleaned[i + 1] === "\n") i++;
      row.push(field.trim());
      if (row.some((cell) => cell !== "")) {
        rows.push(row);
      }
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell !== "")) {
      rows.push(row);
    }
  }

  return rows;
}

export async function parseXlsxMatrix(buffer: Buffer): Promise<string[][]> {
  const workbook = new ExcelJS.Workbook();
  const arrayBuffer = buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength,
  ) as ArrayBuffer;
  await workbook.xlsx.load(arrayBuffer);

  const sheet =
    workbook.getWorksheet("Roster") ?? workbook.worksheets[0];
  if (!sheet) {
    throw new Error("The workbook contains no worksheets.");
  }

  const rows: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const vals: string[] = [];
    const maxCol = Math.max(row.cellCount, 1);
    for (let c = 1; c <= maxCol; c++) {
      const cell = row.getCell(c);
      const text = cell.text ?? (cell.value != null ? String(cell.value) : "");
      vals.push(String(text).trim());
    }
    if (vals.some((v) => v !== "")) {
      rows.push(vals);
    }
  });
  return rows;
}

export function normalizeGoogleSheetsCsvUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid URL format.");
  }

  if (parsed.protocol !== "https:" || parsed.hostname !== "docs.google.com") {
    throw new Error(
      "Only HTTPS links from docs.google.com/spreadsheets are supported.",
    );
  }

  const match = parsed.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (!match) {
    throw new Error(
      "Could not find a Google Sheets spreadsheet ID in that URL.",
    );
  }

  const sheetId = match[1];
  const gidFromQuery = parsed.searchParams.get("gid");
  const gidFromHash = parsed.hash.match(/gid=(\d+)/)?.[1] ?? null;
  const gid = gidFromQuery ?? gidFromHash;

  const exportUrl = new URL(
    `https://docs.google.com/spreadsheets/d/${sheetId}/export`,
  );
  exportUrl.searchParams.set("format", "csv");
  if (gid) exportUrl.searchParams.set("gid", gid);
  return exportUrl.toString();
}

export function validateRosterMatrix(
  matrix: string[][],
  config: TemplateConfig,
): RosterImportPreview {
  if (matrix.length < 2) {
    return {
      teams: [],
      globalErrors: [
        "No roster data found. Include the header row and at least one team row.",
      ],
      globalWarnings: [],
      validCount: 0,
      totalRows: 0,
    };
  }

  const headers = matrix[0].map((h) => h.trim().toLowerCase());
  const seedIdx = headers.findIndex((h) => h === "seed" || h === "#");
  const nameIdx = headers.findIndex(
    (h) => h === "team name" || h === "team" || h === "name",
  );
  const tagIdx = headers.findIndex(
    (h) => h === "tag" || h === "team tag" || h === "abbr",
  );

  const playerIndices: number[] = [];
  const subIndices: number[] = [];

  headers.forEach((h, idx) => {
    if (/^(player|member|starter|p)\s*\d*$/.test(h) || h.startsWith("player ")) {
      playerIndices.push(idx);
    } else if (/^(sub|substitute|reserve)\s*\d*$/.test(h) || h.startsWith("sub ")) {
      subIndices.push(idx);
    }
  });

  if (nameIdx === -1) {
    return {
      teams: [],
      globalErrors: [
        `Missing required "Team Name" column. Download the template for ${config.teamCount} teams x ${config.playersPerTeam} players to get the exact headers.`,
      ],
      globalWarnings: [],
      validCount: 0,
      totalRows: 0,
    };
  }

  const teams: ParsedRosterTeam[] = [];
  const seenNames = new Set<string>();
  const globalErrors: string[] = [];
  const globalWarnings: string[] = [];

  for (let r = 1; r < matrix.length; r++) {
    const row = matrix[r];
    const teamName = (row[nameIdx] ?? "").trim();
    const tag = tagIdx !== -1 ? (row[tagIdx] ?? "").trim() : "";

    const starters = playerIndices
      .slice(0, config.playersPerTeam)
      .map((idx, i) => ({
        slotIndex: i + 1,
        role: "starter" as const,
        gamerTag: (row[idx] ?? "").trim(),
      }))
      .filter((m) => m.gamerTag !== "");

    const subs = subIndices
      .slice(0, config.subsPerTeam)
      .map((idx, i) => ({
        slotIndex: i + 1,
        role: "sub" as const,
        gamerTag: (row[idx] ?? "").trim(),
      }))
      .filter((m) => m.gamerTag !== "");

    // Skip blank pre-numbered template rows (seed only, no name and no players)
    if (!teamName && starters.length === 0 && subs.length === 0 && !tag) {
      continue;
    }

    const errors: string[] = [];
    const warnings: string[] = [];

    if (!teamName) {
      errors.push("Team Name is required.");
    } else {
      const key = teamName.toLowerCase();
      if (seenNames.has(key)) {
        errors.push(`Duplicate team name "${teamName}".`);
      }
      seenNames.add(key);
    }

    const rawSeed = seedIdx !== -1 ? Number(row[seedIdx]) : NaN;
    const seed =
      Number.isInteger(rawSeed) && rawSeed > 0 ? rawSeed : teams.length + 1;

    if (starters.length < config.playersPerTeam) {
      warnings.push(
        `Has ${starters.length}/${config.playersPerTeam} starters configured.`,
      );
    }

    if (teams.length >= config.teamCount) {
      errors.push(
        `Exceeds configured limit of ${config.teamCount} teams.`,
      );
    }

    teams.push({
      rowNumber: r + 1,
      seed,
      name: teamName,
      tag: tag || teamName.slice(0, 4).toUpperCase(),
      members: [...starters, ...subs],
      warnings,
      errors,
    });
  }

  if (teams.length === 0) {
    globalErrors.push(
      "No filled team rows found. Fill at least 2 teams in the template before importing.",
    );
  } else if (teams.length < 2) {
    globalWarnings.push("At least 2 teams are needed to generate a bracket.");
  }

  if (teams.length > config.teamCount) {
    globalErrors.push(
      `Imported ${teams.length} teams, which exceeds the tournament's configured ${config.teamCount}-team cap.`,
    );
  }

  const validCount = teams.filter((t) => t.errors.length === 0).length;
  return {
    teams,
    globalErrors,
    globalWarnings,
    validCount,
    totalRows: teams.length,
  };
}
