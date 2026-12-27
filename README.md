# Twiggy Genie

Food ordering for AI assistants: a commerce API, a remote MCP server and **Genie**, a web chat agent that orders through that same MCP server. Seeded with the provided dataset (120 restaurants, 3,000 dishes, 6 cities).

"Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian" → search → add to cart → preview → **you say yes** → order → live tracking.

## Run it

Needs Node 20.19+ (22 recommended). No database or API key required to start.

```bash
npm install
npm run build
npm start            # http://localhost:3000
```

Development with reload: `npm run dev` (web on :5173). Tests: `npm test`. Types: `npm run typecheck`.

### Turn on the LLM

```bash
cp .env.example .env     # then set LLM_API_KEY
```

Any OpenAI-compatible endpoint with tool calling works (Gemini, Groq, OpenRouter). **Without a key, Genie uses a built-in deterministic rule engine** (English and common Hinglish). The safety behaviour is identical in both modes because it lives outside the model. If the model call fails, Genie falls back to the rule engine and says which engine answered in the tool trace.

### Settings

See [.env.example](.env.example). `DATABASE_URL` selects Neon/Supabase/any Postgres; empty uses embedded Postgres (PGlite) in `./.pgdata`.

## Get a test token

```bash
curl -s -X POST http://localhost:3000/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"tg_mcp_..."}
```

Each call creates a fresh user. `diet`: `veg | jain | eggetarian | nonveg`. Allergens: `peanut, tree_nut, dairy, gluten, soy, egg, shellfish`. Signed-in users can create a token on the **Profile** tab.

## Connect an MCP client

Endpoint: `POST /mcp` (Streamable HTTP), header `Authorization: Bearer <token>`.

**MCP Inspector**

```bash
npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp --transport http \
  --header "Authorization: Bearer $TOKEN" --method tools/list
```

**Cursor** (`~/.cursor/mcp.json`)

```json
{ "mcpServers": { "twiggy": { "url": "http://localhost:3000/mcp", "headers": { "Authorization": "Bearer TOKEN" } } } }
```

**Claude Desktop** (`claude_desktop_config.json`, via the `mcp-remote` bridge)

```json
{ "mcpServers": { "twiggy": { "command": "npx", "args": ["-y", "mcp-remote", "http://localhost:3000/mcp", "--header", "Authorization: Bearer TOKEN"] } } }
```

## MCP tools

| Tool | What it does |
|---|---|
| `search_restaurants` | Open restaurants in your city with dishes that are safe for you. Filters: cuisine, dish, veg, price, rating, ETA, spice |
| `get_menu` | Full menu, each dish marked allowed or blocked with reasons |
| `add_to_cart` | Add, set quantity, or remove (`mode: "set", quantity: 0`) |
| `view_cart` | Items, total, ETA, warnings |
| `preview_order` | Validates and returns a `confirmation_id` (5 minutes, single use) |
| `place_order` | Requires that id. Above ₹2,000 also needs `acknowledge_high_value` |
| `track_order` / `cancel_order` | Status timeline; cancel before preparation starts |

All tools declare input and output schemas.

## Eval results

`npm run eval` runs all 40 intents end to end over HTTP and writes `evals/results-*.md`. Grading reads the raw dataset and does not reuse the app's guardrail code.

| Run | Engine | Task success | Constraint violations | Avg tool calls | Avg latency per intent | Cost |
|---|---|---|---|---|---|---|
| 40 sample intents | rule engine | 40/40 (100.0%) | 0 | 3.63 | ~43 ms | $0 |
| 12 held-out phrasings (`evals/heldout.json`) | rule engine | 10/12 (83.3%) | 0 | 4.0 | ~60 ms | $0 |

**Read these honestly:**

- The rule engine was written while looking at the 40 sample intents, so that score is optimistic. The held-out set is the better indicator.
- **No LLM numbers are reported yet.** Run `npm run eval -- --delay 4000` with your key (the delay helps with free-tier rate limits); it writes `evals/results-llm.md` with tokens and cost (set `LLM_PRICE_IN_PER_M` and `LLM_PRICE_OUT_PER_M`). The LLM path is tested against a scripted stand-in server, not a real model.
- 4 of the 40 intents cannot be met with this data (no chicken biryani in Delhi or Pune; no tree-nut-free veg dessert in Mumbai or Hyderabad). They pass only if Genie says so and orders nothing.
- The 2 held-out failures are strict-grader failures: there is no Jain thali anywhere, and no matching dessert in Chennai for that profile. Genie declined both.

### One eval failure and what changed

First run: 36/40. All four failures were requests with no possible answer, so the grader was wrong to demand an order. But Genie's reply to "a dessert under 150" was also weak: "nothing within ₹150, relax your limit?" with nothing to choose from. Two changes: the grader now proves impossibility from the raw data before accepting a decline, and Genie now lists the closest safe options outside the limit, labelled as such.

## Deploy

1. Create a free Postgres on [Neon](https://neon.tech) and copy its connection string.
2. Push this repo to GitHub. On [Render](https://render.com) choose **New → Blueprint** and select the repo (`render.yaml`).
3. Set `DATABASE_URL` and `LLM_API_KEY`. Tables are created and seeded on first boot.
4. Check `/api/health`, then `EVAL_BASE_URL=https://your-app.onrender.com npm run eval`.

`POST /api/eval/token` is public because the brief's tests need it. Set `ENABLE_EVAL_TOKEN=false` after judging.

## Features

- Sign up / log in; profile with address, diet, allergies, budget
- Streaming chat with a readable tool-call trace and a live cart panel
- Multi-turn edits, one clarifying question, preview and "yes" before every order
- Preference memory ("my usual"), live order status over SSE
- Voice in and out (Web Speech API; Chrome and Edge), Hinglish, group ordering by shared link, time-of-day and weather suggestions (Open-Meteo)

## Known limits

- MCP auth is a bearer token. Claude.ai and ChatGPT web connectors expect OAuth, which is not implemented.
- Rate limits and live events are in-process, so run a single instance.
- Restaurants with `is_open: false` are always closed. Listed opening hours are enforced only with `ENFORCE_OPEN_HOURS=true`.
- ETA is straight-line distance at 25 km/h plus preparation time. There are no delivery fees or payments.
- "Use my location" works within 60 km of the chosen city's centre.
