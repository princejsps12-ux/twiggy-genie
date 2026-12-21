# Twiggy Genie

Twiggy Genie is a food-ordering assistant for the India AI Open hiring contest. The current milestone includes account setup, dining profiles, contest catalog import, and authenticated MCP transport.

## Local setup

Requires Node.js 22+ and a Neon Postgres connection string.

```sh
npm ci
cp -n .env.example .env.local
chmod 600 .env.local
```

In `.env.local`, set `DATABASE_URL` and `GEMINI_API_KEY`. Optionally set `GEMINI_MODEL`. Keep credentials in the ignored local file.

The probe tries `GEMINI_MODEL` (default `gemini-3.8-flash`), then `gemini-3.5-flash`, then `gemini-3.5-flash-lite`. It retries 429 and 503 twice with bounded backoff before advancing and prints the model that answered.

```sh
npm run db:migrate
npm run db:seed
npm run gemini:verify
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) to sign up, sign in, edit your profile, or create an MCP bearer token. Seeding keeps the fixture IDs and records eight sanitized descriptions in `catalog_detections`. Prices are stored in paise. The seed accepts spice level 0 because 430 dishes in the archive use it.

## MCP Inspector

Run this in another terminal while the app is running. The Inspector CLI uses the Modern Streamable HTTP protocol and lists the registered tools; this milestone returns an empty list until the eight commerce tools are connected in step 3.

The production deployment is [twiggy-genie-mu.vercel.app](https://twiggy-genie-mu.vercel.app). To test production, replace `http://localhost:3000` in both commands below with `https://twiggy-genie-mu.vercel.app`. Mint the eval token from the same base URL you use for `/mcp`.

```sh
TOKEN="$(curl --fail --silent --show-error http://localhost:3000/api/eval/token \
  -H 'Content-Type: application/json' \
  --data '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":300}' \
  | node -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(0, "utf8")).token)')"

npx --yes --package=@modelcontextprotocol/inspector@2.20.0 inspector --cli \
  --protocol-era modern http://localhost:3000/mcp --transport http \
  --header "Authorization: Bearer $TOKEN" --method tools/list
unset TOKEN
```

Inspector 2.20.0 declares Node 22.23.4+ in the 22 line or Node 24.22.1+ in the 24 line. The eval endpoint issues a fresh identity and bearer on every successful request, with a seven-day expiration and a database-backed limit of 600 mints per hour per Vercel source IP. Local requests share a bucket. A signed-in account can create a separate 30-day MCP token from the profile page. Both credential types are stored as hashes.

## Checks

```sh
npm test
npm run typecheck
npm run build
npm run check:secrets
```

Run the secret check before every push. It scans staged and committed Git blobs and compares them against the credentials in the ignored local environment file without printing their values.

## AI usage log

- **Research.** Codex inspected and compared the contest CSV and JSON files, identified eight prompt-injected descriptions, and drafted the architecture and build sequence.
- **User corrections.** High totals require MCP-native reconfirmation. `preview_order` will return `requires_reconfirmation` and a message, and `place_order` will require `reconfirm_high_total: true` above ₹2,000. The tool count stays at eight and quantity zero removes an item. Keep sanitized descriptions and log detections. Give eval users seven-day credentials and generous rate limits. Verify the configured Gemini model with a tiny call and fall back to current Flash when appropriate. Make simulator timing configurable with a 60-second default. Write Vitest guardrail tests and maintain this log.
- **Steps 1 and 2.** Codex scaffolded the TypeScript App Router app, created the public GitHub repo, added hashed session and bearer credentials, built the profile and eval token routes, generated migrations, and applied and seeded them on Neon. Codex added seed-time sanitization with detection counts, a Gemini probe, and guardrail tests for the implemented paths. Commerce tools, checkout, order simulation, and chat are scheduled for later steps.
- **Verification.** Codex verified original catalog IDs, all 3,000 seeded dishes, eight detection records, the Neon-backed account flow, and an authenticated `tools/list` call from MCP Inspector. Codex selected Gemini 3.5 Flash-Lite in the local environment after 3.8 Flash returned 503 and verified the fallback with a live generation request.

- **Gemini priority update.** The user asked to prefer full Flash. Codex added the ordered fallback chain, 429/503 backoff, and tests for retry order and the last-resort Lite model.
- **Production transport deployment.** Codex linked the GitHub repository to the Vercel Hobby project, set Production variables in Vercel, deployed the pinned transport commit, and verified Inspector authentication using an eval token minted on the public domain.
