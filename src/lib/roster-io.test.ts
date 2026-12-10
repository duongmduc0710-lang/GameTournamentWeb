import { describe, expect, it } from "vitest";
import {
  buildRosterCsvTemplate,
  buildRosterXlsxTemplate,
  getTemplateHeaders,
  normalizeGoogleSheetsCsvUrl,
  parseCsvMatrix,
  parseXlsxMatrix,
  validateRosterMatrix,
  type TemplateConfig,
} from "./roster-io";

const SAMPLE_CONFIG: TemplateConfig = {
  title: "Winter 5v5",
  teamCount: 4,
  playersPerTeam: 3,
  subsPerTeam: 1,
};

describe("Template generation & roster import", () => {
  it("builds dynamic headers matching playersPerTeam and subsPerTeam", () => {
    expect(getTemplateHeaders(SAMPLE_CONFIG)).toEqual([
      "Seed",
      "Team Name",
      "Tag",
      "Player 1",
      "Player 2",
      "Player 3",
      "Sub 1",
    ]);
  });

  it("generates CSV template with exact teamCount rows and parses back filled rows", () => {
    const csv = buildRosterCsvTemplate(SAMPLE_CONFIG);
    const matrix = parseCsvMatrix(csv);
    expect(matrix).toHaveLength(5); // header + 4 pre-numbered rows

    // Fill 2 teams into CSV
    const filledCsv = [
      "Seed,Team Name,Tag,Player 1,Player 2,Player 3,Sub 1",
      "1,Alpha Squad,ALP,Alice,Bob,Charlie,SubA",
      "2,Bravo Five,BRV,Dave,Eve,,",
      "3,,,,,,",
      "4,,,,,,",
    ].join("\n");

    const parsed = validateRosterMatrix(
      parseCsvMatrix(filledCsv),
      SAMPLE_CONFIG,
    );
    expect(parsed.globalErrors).toHaveLength(0);
    expect(parsed.teams).toHaveLength(2);
    expect(parsed.teams[0].members).toHaveLength(4); // 3 starters + 1 sub
    expect(parsed.teams[1].warnings[0]).toContain("2/3 starters");
  });

  it("round-trips an XLSX template through ExcelJS", async () => {
    const buf = await buildRosterXlsxTemplate(SAMPLE_CONFIG);
    const matrix = await parseXlsxMatrix(buf);
    expect(matrix[0]).toEqual(getTemplateHeaders(SAMPLE_CONFIG));
    expect(matrix).toHaveLength(5);
  });

  it("flags teams exceeding configured teamCount and duplicate names", () => {
    const matrix = parseCsvMatrix(
      [
        "Seed,Team Name,Tag,Player 1,Player 2,Player 3,Sub 1",
        "1,Alpha,ALP,P1,P2,P3,",
        "2,Alpha,ALP2,P1,P2,P3,",
        "3,Gamma,GAM,P1,P2,P3,",
        "4,Delta,DLT,P1,P2,P3,",
        "5,Overflow,OVF,P1,P2,P3,",
      ].join("\n"),
    );

    const preview = validateRosterMatrix(matrix, SAMPLE_CONFIG);
    expect(preview.globalErrors.length).toBeGreaterThan(0);
    expect(preview.teams[1].errors[0]).toContain("Duplicate");
    expect(preview.teams[4].errors[0]).toContain("Exceeds configured limit");
  });

  it("normalizes valid Google Sheets URLs and rejects non-Google hosts", () => {
    expect(
      normalizeGoogleSheetsCsvUrl(
        "https://docs.google.com/spreadsheets/d/1AbCDefGhIjK/edit#gid=12345",
      ),
    ).toBe(
      "https://docs.google.com/spreadsheets/d/1AbCDefGhIjK/export?format=csv&gid=12345",
    );

    expect(() =>
      normalizeGoogleSheetsCsvUrl("http://localhost:8080/secret.csv"),
    ).toThrow();
  });
});
