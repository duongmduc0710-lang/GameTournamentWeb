# OpenBracket (`GameTournamentWeb`)

Open-source (MIT), free, self-hostable web application for hosting and managing online competitive game tournaments with live admin bracket control, player participation, and Battle Royale FFA lobby scoring.

## Features

### Tournament Setup and Roster Management
- **Tournament Configuration First:** Configure game title, format, number of teams (`2-128`), starters per team (`1-12`), substitutes (`0-6`), default Best-Of series, and rulebook.
- **Config-Matched Roster Templates & Import:** Download a tailored `.xlsx` or `.csv` template generated for your exact team count and roster columns, edit offline in Excel or Google Sheets, and import back with validation preview.
- **Unified Add Teams & Post-Import Editing:** Use the single `Add teams` button for both manual entry and spreadsheet/Google Sheets import, and adjust team capacity, roster sizes, or individual teams even after teams are imported or a bracket is active.

### User Accounts, Public Join, and Match Reporting
- **Email/Password Auth + Optional Discord OAuth:** Built-in scrypt-hashed password accounts and HTTP-only session cookies work out of the box with zero external secrets; setting `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET` enables Discord OAuth login.
- **Account Dashboard (`/dashboard`):** View tournaments you host (direct admin access without needing `?token=`) and tournaments you joined. Phase 1 secret `?token=` admin URLs remain supported.
- **Public Join, Invite Codes, and Check-In:** Toggle registration and check-in windows per tournament. Signed-in captains can create teams, share team invite codes (`/t/[slug]?joinTeam=CODE`), and check in.
- **Mutual Score Confirmation & Disputes:** Captains on Side A and Side B can submit match scores and notes. Matching reports auto-complete the match; conflicting reports or dispute flags escalate the match to `Disputed` for admin review.

### Brackets, Custom DAG Routing, and Battle Royale FFA Lobbies
- **Premade Formats + SVG Bracket Graph:** Single Elimination, Double Elimination, Round Robin, Swiss System, and Custom DAG rendered with interactive SVG winner/loser paths and zoom controls.
- **Custom Slot Routing & Cascade Conflict Guard:** Reroute any match winner or loser to any target slot with cycle prevention, and protect live or completed downstream matches when upstream scores change.
- **Battle Royale / FFA Lobbies (`ffa_lobbies`):** Snake-seed teams across lobbies, configure customizable placement points and kill points, score Game 1..N live in an inline grid, and advance the top $N$ teams per lobby into a Finals Lobby or elimination playoff bracket.
- **Live SSE Sync & Audit Log:** Real-time bracket, score, and standings updates over Server-Sent Events (`/api/tournaments/[slug]/events`) plus an immutable admin/player audit log.

## Getting Started

```bash
npm install
cp .env.example .env
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) to configure a tournament, sign in at `/login` or `/register`, and view hosted/joined events at `/dashboard`.

## Scripts

- `npm run dev` - Start local development server
- `npm run build` - Build production bundle
- `npm run typecheck` - Run TypeScript compiler checks
- `npm run lint` - Run ESLint
- `npm test` - Run unit and integration tests with Vitest

## License

MIT - see [LICENSE](./LICENSE).
