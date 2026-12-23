# Twiggy Genie architecture

Twiggy Genie uses Next.js on Vercel, PostgreSQL on Neon, and Gemini through the Vercel AI SDK. Restaurant and dish IDs come from the supplied dataset.

```mermaid
flowchart LR
  Browser -->|Session cookie| Chat["Genie chat route"]
  Inspector["MCP client"] -->|Bearer token| MCP["/mcp · Streamable HTTP"]
  Client["REST client"] -->|Cookie or bearer token| REST["Commerce REST routes"]
  Chat --> Policy["Conversation policy"]
  Policy --> Commerce["Shared commerce service"]
  Policy --> Model["Gemini · read-only tools"]
  Model --> Commerce
  MCP --> Commerce
  REST --> Commerce
  Commerce --> DB[("Neon Postgres")]
  Chat --> DB
  Dataset["Contest dataset"] --> Seed["Drizzle seed"]
  Seed --> DB
```

## Data model

| Records | Role |
| --- | --- |
| Users, profiles, sessions and MCP tokens | Account identity, delivery area and address, diet, allergens, default budget and hashed credentials |
| Cities, restaurants, dishes and catalog detections | Seed data with original IDs, coordinates, opening flags and sanitized descriptions |
| Carts and cart items | A user owns at most one active cart. Foreign keys keep every item in the cart's restaurant. |
| Checkout confirmations, orders and order items | A preview snapshots the quote, owner, cart version and profile version. Placement copies the items into an order. |
| Chat threads and messages | Per-user conversation history, tool receipts, remembered selections and pending approval |
| Rate limits | Database-backed limits on authentication and token minting |

## Requests and checkout

A browser session or a bearer token resolves to an owner on the server. The eval route creates a fresh user with the supplied profile and issues a seven-day bearer. Passwords use salted scrypt. The database stores digests of sessions and MCP tokens. Commerce checks ownership at read and write boundaries, with supporting uniqueness and foreign-key constraints.

The same Zod schemas and service back the eight MCP tools and commerce REST routes. Genie calls those service functions in process. The browser gets newline-delimited events for text, tool calls, and cart updates. A thread lease prevents two overlapping turns from using the same pending approval.

Genie handles recognized writes through code. An ambiguous named dish produces a clarification and a numbered list. A separate policy binds the user's affirmative reply to the preview in that thread. Above ₹2,000 it waits for a second affirmative reply. External assistants use the requires_reconfirmation response and the reconfirm_high_total argument. The service enforces that argument. The external client controls the user-visible conversation.

Checkout locks the affected records and checks owner, expiry, single use, cart and profile versions, quote contents, restaurant availability, diet and allergens. The transaction consumes the confirmation and creates the order together.

## Trade-offs

- **Distance and time.** The estimate combines the highest eligible preparation time and Haversine distance at 25 km/h. City-only profiles use approximate centre coordinates. Opening eligibility uses the dataset's is_open flag. Calendar schedules and road routing are outside the simulation.
- **Order status.** Placement stores simulated milestone times. Each tracking read derives the current state from elapsed time. This avoids a background worker and supports repeatable tests. Tracking uses a subsequent request.
- **Catalog safety.** The seed builds a standard description from cuisine and city and flags suspicious originals. The model receives description text as untrusted data. Write tools stay outside model control and validate the user's cart constraints on the server.
- **Availability and evaluation.** The server can browse and handle common ordering flows without Gemini. Model-assisted discovery can vary with provider availability. The dataset eval exercises the chat API end to end. The MCP contract has separate unit and live client checks.
