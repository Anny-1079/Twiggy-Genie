# Architecture

```
 Browser (React) ──REST + SSE──▶ Express
                                  ├─ /api   Commerce API, auth, Genie chat
 Claude Desktop / Cursor ───────▶ ├─ /mcp   MCP server (Streamable HTTP, bearer)
                                  │           ▲
                     Genie agent ─┼───────────┘  (real MCP client over HTTP)
                                  └─ domain/  rules ──▶ Postgres (Neon) or PGlite
                                     order simulator
```

One process, one language (TypeScript). `src/server/domain` is the only code that touches carts and orders; REST and MCP are thin layers over it, so a guardrail cannot exist in one and be missing from the other.

## Data model

`users → profiles (1:1)`, `tokens` (SHA-256 hashes only), `restaurants → dishes`, `carts → cart_items`, `confirmations`, `orders → order_items, order_events`, `chat_messages`, `chat_state`. Every cart, confirmation, order and message carries `user_id`, and every query filters on it. Passwords use bcrypt.

## Why the confirmation id lives in code

A prompt is a request; a model can ignore it, be tricked by text it reads, or be somebody else's model entirely. `placeOrder()` is the only function that inserts an order, and it requires a `confirmation_id` that:

- was issued by `preview_order` to this user,
- is unexpired (5 minutes) and unused (claimed atomically, so two parallel calls place one order),
- matches a hash of the exact items, quantities, prices, restaurant and address previewed,
- still passes diet, allergy and open-restaurant checks at the moment of placing.

**What this does not guarantee over MCP:** a third-party assistant can call `preview_order` and then `place_order` without asking its user. The server cannot see a human. It guarantees that the order equals a validated preview. **Genie goes further:** the model is never given `place_order`; code calls it only when the user's message is an explicit yes.

## How the agent decides to ask or act

One turn, in `genie/agent.ts`:

1. Constraints stated in chat ("no peanuts", "under ₹300") are parsed by code and can only tighten the profile. They are injected into every tool call, so a model cannot drop them.
2. "yes"/"no" to a pending preview is handled without any model.
3. **Ask** when acting would be a guess: the cart is empty and the message names no dish, cuisine, meal type, taste, price, time or restaurant ("something nice", "make it two"). Only once: the reply is merged with the original message.
4. **Act** otherwise: the LLM or rule engine edits the cart through MCP. Adding is reversible and cheap; ordering is not, so it always waits.
5. If the cart changed, code calls `preview_order` and asks for a yes. Above ₹2,000 it asks twice.

## Guardrails

| Risk | Enforcement |
|---|---|
| Allergen | `violations()` on add, preview and place. An obvious dish name ("prawn", "paneer") counts even if the tag is missing |
| Diet | Same check. `diet` passed to a tool can only be stricter than the profile |
| Budget | `max_total` enforced at preview; default budget produces a warning; > ₹2,000 needs a second acknowledgement |
| Injected restaurant text | Instruction-like text is removed before it leaves the API. No tool can change an address. Restaurant text cannot produce a user's "yes" |
| Closed restaurant | Checked on add, preview and place |

The injection filter is pattern-based and a new phrasing could slip past it. The design does not depend on it: the worst outcome of injected text reaching a model is a wrong *cart*, still subject to the checks above and shown to the user before anything is ordered.

## Trade-offs

- **Own agent loop instead of a framework:** about 120 lines, works with any OpenAI-compatible provider, and keeps the control flow visible.
- **Rule engine:** makes the app and its evals work with no key and gives a fallback when a free tier rate-limits. It handles a narrower range of language than a model.
- **Stateless MCP:** a new server per request, identity from the token; no sessions to leak between users.
- **Group orders:** a friend's items are checked against the friend's diet and allergies, not the host's, and are labelled with their name. The host still confirms the whole order.
