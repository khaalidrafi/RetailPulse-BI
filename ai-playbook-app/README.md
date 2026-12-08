# RetailPulse BI — AI Strategic Playbook App

Optional web add-on for the analytics project in the repo root. It renders the same sales &
retention analytics in an interactive dashboard and generates **Gemini AI strategic
recommendations** that are anchored to the client's engagement priorities: SKU bundling,
inventory focus, win-back campaigns, VIP retention, and international market growth.

## Architecture

- **Express + TypeScript server** (`server.ts`) — at startup it parses
  `../data/cleaned_retail_data.csv` (the single source of truth, same file the notebook uses)
  and deterministically aggregates all KPIs, slices, SKU rankings and VIP tables in memory.
  No dashboard JSON artifact exists — there is exactly one data copy in the repo.
- **`GET /api/analytics`** — serves the aggregated analytics payload.
- **`POST /api/recommendations`** — Google-authenticated endpoint that builds a filtered
  analytics snapshot and asks Gemini for 5 data-cited recommendations. The prompt embeds the
  client's demanded focus areas and forbids invented numbers.
- **React + Vite frontend** (`src/`) — dashboard charts (Plotly) and the AI playbook view.

## Setup

```bash
cd ai-playbook-app
bun install          # or: npm install
export GEMINI_API_KEY=...   # server-side only, never committed
bun run dev          # or: npm run dev  -> http://localhost:3000
```

## Security Notes

- **No secrets in the repo.** The Gemini key is read exclusively from the `GEMINI_API_KEY`
  environment variable (`.env.example` contains placeholders only; `.env*` is git-ignored).
- `firebase-applet-config.json` contains only the **public Firebase web-client config**
  (project ID, web API key, app ID). Firebase web API keys are identifiers, not secrets —
  they are safe to ship in client code. Access control is enforced server-side:
  the AI endpoint verifies a Google ID token with Firebase Admin before calling Gemini,
  and Firestore rules (`firestore.rules`) deny all direct client reads/writes.
- Recommendation requests are validated against allow-lists (quarter, market, country,
  focus) before any AI call, and the request body is capped at 32 kB.

## Data Reconciliation

The server's TypeScript aggregation mirrors `main.py` / the notebook exactly. Verified against
the reference dataset: 524,878 rows · £10,642,110.80 net sales · 19,960 orders · 4,338
identified customers · £8,273,219.33 repeat-buyer revenue · 1,428 Guest orders
(£1,754,901.91).
