# Eval results

| Metric | Value |
|---|---|
| date | 2026-12-27 |
| engine | rules, code |
| intents | 12 |
| task success | 10/12 (83.3%) |
| constraint violations | 0 |
| impossible requests correctly declined | 0/0 |
| orders placed | 7 |
| avg tool calls | 4 |
| avg latency ms | 58 |
| p95 latency ms | 153 |
| tokens | 0 |
| total cost usd | 0 |

| # | Profile | Request | Outcome | Pass | Tool calls | ms |
|---|---|---|---|---|---|---|
| H1 | veg, Hyderabad | mujhe 300 ke andar kuch teekha chahiye | ordered | yes | 5 | 153 |
| H2 | nonveg, no dairy, Mumbai | get me butter chicken | declined | yes | 3 | 58 |
| H3 | jain, no tree_nut, Chennai | something sweet please | declined | **no**: could not complete the request | 3 | 41 |
| H4 | eggetarian, Delhi | i could really go for a brownie | ordered | yes | 5 | 59 |
| H5 | veg, no gluten, Pune | dinner for 2 under 700 | ordered | yes | 5 | 52 |
| H6 | nonveg, Bengaluru | hungry! | asked | yes | 0 | 11 |
| H7 | nonveg, no peanut,soy, Hyderabad | kung pao chicken | declined | yes | 3 | 38 |
| H8 | veg, Bengaluru | healthy lunch, not too spicy, within 45 minutes | ordered | yes | 5 | 58 |
| H9 | nonveg, Chennai | can you send over a couple of masala dosas | ordered | yes | 5 | 57 |
| H10 | veg, no dairy, Delhi | I can't have milk products. Need a snack below 200 | ordered | yes | 5 | 58 |
| H11 | nonveg, Mumbai | 12 plates of fish fry for a party | ordered | yes | 5 | 61 |
| H12 | veg, Pune | I don't eat onion or garlic, jain thali please | declined | **no**: could not complete the request | 4 | 50 |
