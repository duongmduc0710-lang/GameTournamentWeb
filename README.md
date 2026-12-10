# OpenBracket (`GameTournamentWeb`)

Open-source (MIT), free, self-hostable web application for hosting and managing online competitive game tournaments with live admin bracket control.

## Phase 1 Features

- **Tournament Configuration First:** Configure game title, format, number of teams (`2–128`), starters per team (`1–12`), substitutes (`0–6`), default Best-Of series, and ruleset.
- **Config-Matched Roster Templates & Import:** Once configured, download a tailored `.xlsx` or `.csv` template generated for your exact team count and roster columns, edit offline in Excel or Google Sheets, and upload back (or paste a public Google Sheets link) with live validation preview.
- **Premade & Custom DAG Bracket Engine:**
  - Premade generators: **Single Elimination** (with $N+1$ seeding and automatic Byes), **Double Elimination** (Winners + Losers + Grand Final), **Round Robin**, **Swiss System** (round-by-round pairing without rematches + Buchholz tie-breakers), and **Custom DAG** skeletons.
  - **Custom Winner/Loser Slot Routing:** Reroute any match's winner or loser to any target match and slot (`A` or `B`) with automatic cycle detection.
  - **Cascade Conflict Guard:** Safely updates unstarted downstream matches when an earlier result changes, and prompts the admin before resetting downstream matches that are already live or completed.
- **Live Admin Bracket Console & Global Spectator Sync:**
  - Adjust scores live, override match winners, swap sides, reassign slots, add custom match nodes, and change `BoN` or per-match rules on the fly.
  - Spectators watch `/t/[slug]` with zero-reload real-time updates pushed over Server-Sent Events (SSE).
  - Immutable per-tournament audit log tracks every administrative change.

## Tech Stack

- **Framework:** Next.js 16 (App Router, TypeScript, Tailwind CSS)
- **Database:** Drizzle ORM + LibSQL/SQLite (`file:./local.db` locally, Turso/LibSQL-compatible for global deployment)
- **Templates & Parsing:** ExcelJS (`.xlsx` & `.csv`) + public Google Sheets CSV export
- **Real-Time Sync:** Server-Sent Events (`GET /api/tournaments/[slug]/events`)
- **Validation & Testing:** Zod + Vitest

## Getting Started

```bash
npm install
cp .env.example .env
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) to configure a tournament and unlock the Admin Console.

## Scripts

- `npm run dev` — Start local development server
- `npm run build` — Build production bundle
- `npm run typecheck` — Run TypeScript compiler checks
- `npm run lint` — Run ESLint
- `npm test` — Run unit and integration tests with Vitest

## License

MIT — see [LICENSE](./LICENSE).
