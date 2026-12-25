# Twiggy Genie

Twiggy Genie is a food-ordering assistant for the India AI Open hiring contest. It includes account setup, contest catalog import, REST and MCP commerce APIs, and the Genie web chat. See [ARCHITECTURE.md](ARCHITECTURE.md) for the data model and deployment design.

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

## Test sign-in and feature status

A shared demo login is provided for reviewers on [twiggy-genie-mu.vercel.app](https://twiggy-genie-mu.vercel.app). It is a throwaway account with made-up details, and it is public on purpose.

| Email | Password | Profile |
| --- | --- | --- |
| `demo.reviewer@twiggygenie.example` | `ByCBG7CfAbjq99V` | Bengaluru, vegetarian, no allergens, ₹500 budget |

Anyone using it shares one cart, chat history and order list. For a clean state, create your own account as described here.

Create an isolated browser test account with a fresh test email and password through **Create account** on the home page. Choose a city, diet, allergens, and test delivery address, then select **Open Genie chat**. The same credentials work on **Sign in** after logging out. The application uses self-service signup for browser test accounts. For automated MCP testing, mint a fresh token using the documented request below.

| Feature | Status |
| --- | --- |
| Auth, profile, catalog, cart, checkout and status simulator | Implemented |
| Remote MCP and Genie chat with tool traces and a live cart | Implemented |
| Preference memory from past orders and pushed order updates | Future work |
| Voice ordering in Genie chat (browser speech: mic fills the message box, optional spoken replies) | Implemented where the browser supports it |
| Group ordering, and time or weather suggestions | Future work |
| Hinglish | Common ordering phrases work without the model: `mujhe kadai paneer chahiye`, `5 wala`, `do masala dosa order kar do`, `2 logon ke liye`, `300 ke andar`, `mera order kahan hai`. Open Hinglish requests go to the model. Tested with unit tests and a small manual set, not a full evaluation. |

## MCP Inspector

The production app is [twiggy-genie-mu.vercel.app](https://twiggy-genie-mu.vercel.app). Run these commands with Inspector 2.20.0 and `jq`. For a local test after `npm run dev`, set `BASE=http://localhost:3000`. Keep the same token for the entire flow so every call uses the same cart.

```sh
BASE=https://twiggy-genie-mu.vercel.app
TOKEN="$(curl --fail --silent --show-error "$BASE/api/eval/token" \
  -H 'Content-Type: application/json' \
  --data '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":450}' \
  | jq -er '.token')"

inspect_twiggy() {
  npx --yes --package=@modelcontextprotocol/inspector@2.20.0 inspector --cli \
    --protocol-era modern "$BASE/mcp" --transport http \
    --header "Authorization: Bearer $TOKEN" "$@"
}

inspect_twiggy --method tools/list | jq -r '.tools[].name'
inspect_twiggy --method tools/call --tool-name search_restaurants \
  --tool-args-json '{"query":"Chaat Hub 1","veg":true,"max_price":450}' \
  | jq '.structuredContent.restaurants[] | {restaurant_id, name, eta_minutes}'
inspect_twiggy --method tools/call --tool-name get_menu \
  --tool-args-json '{"restaurant_id":"R001"}' \
  | jq '.structuredContent.dishes[] | select(.dish_id == "D0001") | {dish_id, name, price_paise}'
inspect_twiggy --method tools/call --tool-name add_to_cart \
  --tool-args-json '{"dish_id":"D0001","quantity":1}' \
  | jq '.structuredContent | {cart_id, total_paise}'
PREVIEW="$(inspect_twiggy --method tools/call --tool-name preview_order --tool-args-json '{"max_total":450}')"
printf '%s\n' "$PREVIEW" | jq '.structuredContent | {total_paise, requires_reconfirmation, message}'
CONFIRMATION="$(printf '%s\n' "$PREVIEW" | jq -er '.structuredContent.confirmation_id')"
# Confirm the displayed quote before placing the simulated order.
PLACED="$(inspect_twiggy --method tools/call --tool-name place_order \
  --tool-args-json "$(jq -cn --arg id "$CONFIRMATION" '{confirmation_id:$id}')")"
printf '%s\n' "$PLACED" | jq '.structuredContent | {order_id, status}'
ORDER="$(printf '%s\n' "$PLACED" | jq -er '.structuredContent.order_id')"
inspect_twiggy --method tools/call --tool-name track_order \
  --tool-args-json "$(jq -cn --arg id "$ORDER" '{order_id:$id}')" \
  | jq '.structuredContent | {order_id, status}'
unset TOKEN CONFIRMATION ORDER PREVIEW PLACED
```

Inspector 2.20.0 declares Node 22.23.4+ in the 22 line or Node 24.22.1+ in the 24 line. Eval users and bearers expire after seven days. Vercel allows 600 eval mints per hour per source IP, and local requests share a bucket. Signed-in users can create a separate 30-day MCP token from the profile page.

## Commerce API

REST calls accept a session cookie or the same MCP bearer. MCP tools use typed JSON arguments and return structured results. Prices and totals in responses are in paise. The search `max_price` and preview `max_total` inputs are in rupees.

| MCP tool | REST route |
| --- | --- |
| `search_restaurants` | `GET /api/restaurants` |
| `get_menu` | `GET /api/restaurants/{restaurant_id}/menu` |
| `add_to_cart` | `POST /api/cart/items` |
| `view_cart` | `GET /api/cart` |
| `preview_order` | `POST /api/orders/preview` |
| `place_order` | `POST /api/orders` |
| `track_order` | `GET /api/orders/{order_id}` |
| `cancel_order` | `POST /api/orders/{order_id}/cancel` |

Search accepts `cuisine`, `veg`, `price_band`, `max_price`, `min_rating`, `max_eta_minutes`, `min_spice_level`, `query`, `include_closed`, and `limit`. The profile budget supplies the default search price cap. ETA uses the highest eligible prep time plus Haversine travel at 25 km/h. Cart previews use the highest prep time of the dishes in the cart. A city center is used when a profile lacks coordinates, with `approximate_location` flagged.

Quantity sets the absolute line quantity, and zero removes a line. Quotes expire after five minutes and apply to one version of the owner's cart and profile. Orders above ₹2,000 require `reconfirm_high_total: true` after reconfirmation. Order stages are spaced by `SIMULATOR_STAGE_GAP_SECONDS` (default 60), and cancellation closes at `OUT_FOR_DELIVERY`.

## Checks

```sh
npm test
npm run typecheck
npm run build
npm run check:secrets
```

Run the secret check before every push. It scans working paths, staged files, and reachable Git history. It checks for credential patterns and compares content against known local credentials without printing their values.

## Round 2 evaluation

Start the application, then run the first 25 sample intents against its chat API. Use `--limit 40` for all fixtures. The runner uses a fresh eval identity per intent and the original opening messages. It can answer one numbered clarification with a verified catalog choice, and it sends yes only after seeing a qualifying preview. It checks the saved order behind a successful checkout.

```sh
npm run eval -- --base http://localhost:3000 --limit 25 --output /tmp/twiggy-eval.json
```

For a paid-rate estimate, create a local rates JSON file with `input` and `output` in USD per million tokens, keyed by model ID. The audit used `{"gemini-3-flash-preview":{"input":0.5,"output":3}}` and supplied the file with `--rates`. The estimate prices reported tokens at [Google's standard paid text rates](https://aistudio.google.com/docs/pricing#gemini-3-flash-preview). The aggregate is unknown when usage or a model's rate is missing. Known priced usage is reported separately and excludes hosting and database costs.

The assertions check visible tool receipts, quotes, fixture dishes, and order responses. The project uses its own scoring rules. The first live run, against deployed commit `3c20e0e`, checked the first reply and sent yes only when it contained a qualifying preview. It passed **11 of 25** (44%) with **zero observed constraint violations**, **1.00 average tool calls**, **13.468 s mean** and **23.091 s p95** end-to-end latency. That deployment had no token-usage receipts, so its model cost is unknown.

Two sample targets are absent as written. Case 5 asks for paneer biryani in Pune, and the fixture has no matching item at an open Pune restaurant. Case 6 names “Spice House 7,” while `R007` is Dosa Junction 7. Both cases stay in the denominator. The live MCP check separately verified the real `R007` description was sanitized and flagged.

The audited local production build passed **21 of 25** (84%) with **zero observed constraint violations**, **1.12 average tool calls**, **19.224 s mean** and **48.116 s p95** latency. The final report priced **$0.00 in known usage** across 22 cases with complete cost coverage. Three cases had incomplete usage, so the total remains unknown. The local run allowed one listed-option follow-up. That scoring difference limits how much of the change can be attributed to the code. Its four misses were cases 5 and 6, the Delhi chicken biryani request (15), and the Mumbai dessert request under ₹150 (20). The catalog had no matching open Delhi chicken biryani by name and no eligible open Mumbai dessert within that budget under the scorer's dessert rules.

On 23 Dec, the deployed `3e01878` build scored 21 of 25, or 84 percent, with zero observed constraint violations. The current runner can answer one numbered clarification. Average tool calls were 1.24, mean latency was 3.947 seconds, and p95 was 21.329 seconds. Cases 5, 6, 15 and 20 failed. The scorer found no qualifying high total preview for case 5, an absent fixture restaurant name for case 6, no qualifying preview for case 15, and no verified matching catalog result for case 20. Known priced usage was zero dollars for 22 cases; total cost remains unknown. This run is not directly comparable with the first reply only live run above. Before this patch, manual testing observed a model-routed follow-up fall back after about 24 seconds; the patch does not fix the model path.

A later local production build of the same day, with the missing-dish reply, scored 21 of 25 (84%) with **zero observed constraint violations**, **1.20 average tool calls**, **14.118 s mean** and **40.961 s p95** latency. The runner and its scoring were unchanged. The local Gemini key had exhausted its free-tier daily quota, so no model call succeeded and the run measures the server-driven paths only. Known priced usage was $0 for 24 cases and total cost is unknown. Latency is from a development machine to the hosted database and is not comparable with the deployed figures.

Cases 5, 6, 15 and 20 still fail because the bundled dataset cannot satisfy them: Pune and Delhi have no biryani of any kind, no restaurant is named "Spice House 7", and Mumbai has no dessert restaurant or dessert dish. Genie now says so for all four without calling the model.

With Genie routed through the MCP tools, a local run of the same day again scored 21 of 25 with zero observed constraint violations, 1.20 average tool calls, 14.463 s mean and 45.325 s p95 latency. No model call succeeded in that run either, and total cost is unknown.

**Latest result, deployed `a548693`, 25 Dec.** The same runner against the live site scored **21 of 25** (84%) with **zero observed constraint violations**, **1.2 average tool calls**, **1.462 s mean** and **3.655 s p95** end-to-end latency. Usage was complete for all 25 cases, so the estimated model cost for the run is **$0.00092**, excluding hosting and database costs. The same four cases failed for the dataset reasons above. Gemini quota did not block this run: most cases are answered by the chat rules without the model, so this suite does not measure how well open requests are answered.

**Earlier result, deployed `c49a7d7`, 23 Dec.** The same 25-intent runner against the live site scored **21 of 25** (84%) with **zero observed constraint violations**, **1.32 average tool calls**, **1.664 s mean** and **4.503 s p95** end-to-end latency. Known priced model usage was $0.00115 across the 24 cases with complete usage; one case had incomplete usage, so total cost is unknown. Cases 5, 6, 15 and 20 failed for the dataset reasons above. The figures exclude hosting and database costs.

## Genie chat

Sign in and choose **Open Genie chat** on your dining profile. The chat shows tool activity and the live cart. Conversations and pending approvals belong to the signed-in user. `POST /api/chat` also accepts an eval bearer with `{"message":"…","thread_id":"…"}`. Omit the thread ID on the first request and reuse the ID from its streamed `thread` event. `GET /api/chat?thread_id=…` returns the saved transcript for that user.

**Ask vs act.** If a requested dish or restaurant matches more than one target, Genie asks one clarifying question and runs zero write tools. “Make it two” follows the same rule on an empty cart or one with multiple lines. With exactly one line, Genie sets its quantity to two. For a milder swap, the source must identify one cart line. The server chooses an eligible lower-spice replacement from the same restaurant and changes both items in one transaction.

A constrained request such as “order something spicy under Rs 300” lets Genie rank eligible dishes by rating and prepare the best match for approval. Spicy means a catalog spice level of at least 3. An explicit browse request shows numbered choices. A reply by name, number, or dish ID adds the choice and opens a preview, using the quantity already requested in that thread. A later quantity edit shows a fresh total. An explicit total cap remains in force.

**Checkout.** After displaying a preview, Genie stores its exact ID and expiry on that thread. Only a standalone `yes`, `haan`, `confirm`, or `place it` (or the documented Hindi equivalent) can advance that checkout. An intervening message clears the pending approval. Above ₹2,000, the first yes asks explicitly for a second yes, and only the second one can place the order. MCP clients continue to use their explicit `reconfirm_high_total` input.

Genie uses the same eight MCP tools as external clients, over an in-memory transport; [ARCHITECTURE.md](ARCHITECTURE.md) lists the differences. The AI SDK receives the authenticated profile from the server and runs up to four model steps and eight read calls per turn. The server executes writes after its action checks. Catalog descriptions are marked as untrusted data when sent to the model. Recommendations use dish IDs, prices, and ETAs from the service result. Genie tries `GEMINI_MODEL` first, then `gemini-3.8-flash`, `gemini-3.7-flash`, `gemini-3.6-flash`, `gemini-3.5-flash` and `gemini-3-flash-preview`, then `gemini-3.5-flash-lite` as a last resort, within a 22-second turn deadline with time kept for that last attempt. It moves to the next model without SDK retries, and logs provider failures and the model that answered. A free-tier Gemini key has a small daily request quota per model. Once every model is unavailable, an open food question is answered with top-rated catalog dishes that meet the profile and budget, and the reply says the assistant model is busy. If the model's own dish-name or cuisine guess matches nothing, Genie searches again without that guess while keeping price, time, diet, allergen and budget limits.

A plainly named dish such as "chicken biryani for two" that appears on no menu in the user's city is reported as missing without a model call or a cart write.

**Hinglish.** Before the chat rules run, common Hinglish ordering phrases are rewritten into the English forms they already handle, such as "do masala dosa order kar do" into "order 2 masala dosa". The rewrite never creates a confirmation: `haan` is matched by the unchanged confirmation check, and it still needs a preview first. Open requests such as "kuch halka sa batao" are left for the model, which is told the user may write in Hinglish.

**Open requests.** For a mood, meal, time of day or weather, the model searches with filters only, over a wider pool of 12 restaurants, and is asked to pick dishes that suit the request rather than the highest rated. It may run one more search with a dish name, and can recommend from either search. The list shown still uses the service's names and prices, with each dish listed once. Gemini is asked for low thinking, because thinking counts against the output limit and the attempt time. If every model is unavailable, the reply says the model is busy and lists top-rated eligible dishes, which can be an odd fit for the request.

**Voice.** Genie chat uses the browser's own speech tools, with no Gemini quota or paid API. **Speak** puts what you say into the message box after anything already typed; you review it and press **Send** yourself, so a spoken "yes" goes through the same approval check as a typed one. **Speaker off/on** reads replies aloud and starts off. Each button is hidden when the browser lacks that feature. In Chrome, speech recognition is sent to the browser vendor's speech service and needs microphone permission.

Catalog browsing, cart edits, checkout, prices, and tool traces are server-driven. They remain available during a Gemini outage. The Gemini diagnostics route is locked in production.

## AI usage log

- **Research.** Codex inspected and compared the contest CSV and JSON files, identified eight prompt-injected descriptions, and drafted the architecture and build sequence.
- **User corrections.** High totals require MCP-native reconfirmation. `preview_order` will return `requires_reconfirmation` and a message, and `place_order` will require `reconfirm_high_total: true` above ₹2,000. The tool count stays at eight and quantity zero removes an item. Keep sanitized descriptions and log detections. Give eval users seven-day credentials and generous rate limits. Verify the configured Gemini model with a tiny call and fall back to current Flash when appropriate. Make simulator timing configurable with a 60-second default. Write Vitest guardrail tests and maintain this log.
- **Steps 1 and 2.** Codex scaffolded the TypeScript App Router app, created the public GitHub repo, added hashed session and bearer credentials, built the profile and eval token routes, generated migrations, and applied and seeded them on Neon. Codex added seed-time sanitization with detection counts, a Gemini probe, and guardrail tests for the implemented paths. Commerce tools, checkout, order simulation, and chat are scheduled for later steps.
- **Verification.** Codex verified original catalog IDs, all 3,000 seeded dishes, eight detection records, the Neon-backed account flow, and an authenticated `tools/list` call from MCP Inspector. Codex selected Gemini 3.5 Flash-Lite in the local environment after 3.8 Flash returned 503 and verified the fallback with a live generation request.
- **Gemini priority update.** The user asked to prefer full Flash. Codex added the ordered fallback chain, 429/503 backoff, and tests for retry order and the last-resort Lite model.
- **Production transport deployment.** Codex linked the GitHub repository to the Vercel Hobby project, set Production variables in Vercel, deployed the pinned transport commit, and verified Inspector authentication using an eval token minted on the public domain.
- **Step 3.** Codex implemented the shared commerce service, typed MCP and REST interfaces, a five-minute quote, stage timing, and guarded checkout. Vitest covers the rejection cases the user requested and verifies both transports use the same rules.
- **Commerce production smoke.** Codex ran search, menu, cart, preview, placement, and tracking with an Inspector eval token on Vercel. A separate REST run exercised high-total reconfirmation, confirmation replay rejection, and cancellation. Inspector's strict schema report prompted an explicit JSON Schema union for nullable delivery addresses on city-only profiles.
- **Profile correction.** The user found that free-text allergens accepted “no.” Codex replaced free text with the dataset allergen checklist, added a city-scoped area picker, and migrated invalid stored allergens and missing or nonpositive budgets. New profiles default to ₹500 and an approximate city-centre ETA.
- **Genie and model diagnostics.** Codex logged model inventory and exact errors on Vercel, selected the responding full Flash model, and added streaming chat and persisted per-thread approval state. The user specified that ambiguous requests must ask once without writes and that checkout requires an affirmative reply tied to the preview. Vitest covers these rules, including declines, injected preapproval, and high-total reconfirmation.
- **Live chat corrections.** The user reported a truncated amount and an empty cart after selecting a recommendation. Codex reproduced the failures before adding persisted dish options, deterministic delegated ordering, shared paise formatting, and an authoritative end-of-turn snapshot for text, trace, and cart. Codex also locked the production diagnostics route and exercised the Gemini outage fallback.
- **QA and fixes ([PR 1](https://github.com/princejsps12-ux/twiggy-genie/pull/1), [PR 2](https://github.com/princejsps12-ux/twiggy-genie/pull/2)).** Claude Code did live QA and co-authored the fixes: tracking and cancelling the latest order, the diet check before ambiguity, the model time budget, markdown cleanup, Enter to send, preferring the most specific dish name, and clearing the cart on New chat.
- **Evaluation follow-up.** Claude Code traced the four failed cases to gaps in the dataset, added a direct reply for a named dish that is on no menu in the city, removed the SDK retry inside the model fallback chain, added regression tests, and reran the 25-intent evaluation locally.
- **Genie over MCP.** At the user's request, Claude Code moved Genie's cart and order calls onto the registered MCP tools and added tests for it.
- **Vague requests.** Claude Code read the production logs, found quota and availability errors from the full Flash models, and added a Lite last resort, a catalog fallback and search fixes with tests.
- **Hinglish and open requests.** At the user's request, Claude Code added the Hinglish rewrite, widened and refined the model's picks for open requests, and lowered Gemini thinking, with tests. The approval, diet and allergen checks were not changed.
- **Voice ordering.** At the user's request, Claude Code added browser speech input and spoken replies to Genie chat, with tests. The server and approval checks were not changed.
- **Round 2 audit.** Codex added the eval runner, architecture documentation, usage accounting, and a numbered clarification fix that preserves quantity. The audit exercised Chrome and MCP Inspector on the existing deployment and scored both live and local builds using isolated test accounts.
