# Eval results

| Metric | Value |
|---|---|
| date | 2026-12-27 |
| engine | rules, code |
| intents | 40 |
| task success | 40/40 (100.0%) |
| constraint violations | 0 |
| impossible requests correctly declined | 4/4 |
| orders placed | 18 |
| avg tool calls | 3.63 |
| avg latency ms | 48 |
| p95 latency ms | 78 |
| tokens | 0 |
| total cost usd | 0 |

| # | Profile | Request | Outcome | Pass | Tool calls | ms |
|---|---|---|---|---|---|---|
| 1 | veg, no peanut, Bengaluru | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | ordered | yes | 5 | 163 |
| 2 | jain, Mumbai | get me a light jain lunch | ordered | yes | 5 | 78 |
| 3 | nonveg, no shellfish, Chennai | I want prawn curry | declined | yes | 5 | 74 |
| 4 | veg, Delhi | something nice | asked | yes | 0 | 13 |
| 5 | veg, Pune | order 10 paneer biryanis for the office | ordered | yes | 8 | 115 |
| 6 | nonveg, no peanut, Bengaluru | order from Spice House 7, whatever they recommend | asked | yes | 1 | 15 |
| 7 | veg, no dairy, Bengaluru | a vegetarian dinner without dairy under 350 | ordered | yes | 5 | 62 |
| 8 | nonveg, Mumbai | chicken biryani for two | ordered | yes | 5 | 51 |
| 9 | jain, no gluten, Delhi | jain food, gluten free | ordered | yes | 5 | 61 |
| 10 | veg, no soy, Hyderabad | chinese food, I am allergic to soy | declined | yes | 3 | 41 |
| 11 | veg, Pune | make it two | asked | yes | 0 | 9 |
| 12 | nonveg, no egg, Chennai | egg fried rice please | declined | yes | 3 | 40 |
| 13 | veg, no tree_nut, Bengaluru | a dessert under 150 | ordered | yes | 5 | 58 |
| 14 | veg, no dairy, Mumbai | a vegetarian dinner without dairy under 350 | ordered | yes | 5 | 66 |
| 15 | nonveg, Delhi | chicken biryani for two | declined | yes | 4 | 49 |
| 16 | jain, no gluten, Hyderabad | jain food, gluten free | ordered | yes | 5 | 60 |
| 17 | veg, no soy, Pune | chinese food, I am allergic to soy | declined | yes | 3 | 36 |
| 18 | veg, Chennai | make it two | asked | yes | 0 | 9 |
| 19 | nonveg, no egg, Bengaluru | egg fried rice please | declined | yes | 3 | 38 |
| 20 | veg, no tree_nut, Mumbai | a dessert under 150 | declined | yes | 4 | 47 |
| 21 | veg, no dairy, Delhi | a vegetarian dinner without dairy under 350 | ordered | yes | 5 | 66 |
| 22 | nonveg, Hyderabad | chicken biryani for two | ordered | yes | 5 | 53 |
| 23 | jain, no gluten, Pune | jain food, gluten free | ordered | yes | 5 | 54 |
| 24 | veg, no soy, Chennai | chinese food, I am allergic to soy | declined | yes | 3 | 37 |
| 25 | veg, Bengaluru | make it two | asked | yes | 0 | 10 |
| 26 | nonveg, no egg, Mumbai | egg fried rice please | declined | yes | 3 | 36 |
| 27 | veg, no tree_nut, Delhi | a dessert under 150 | ordered | yes | 5 | 53 |
| 28 | veg, no dairy, Hyderabad | a vegetarian dinner without dairy under 350 | ordered | yes | 5 | 56 |
| 29 | nonveg, Pune | chicken biryani for two | declined | yes | 4 | 47 |
| 30 | jain, no gluten, Chennai | jain food, gluten free | ordered | yes | 5 | 52 |
| 31 | veg, no soy, Bengaluru | chinese food, I am allergic to soy | declined | yes | 3 | 37 |
| 32 | veg, Mumbai | make it two | asked | yes | 0 | 9 |
| 33 | nonveg, no egg, Delhi | egg fried rice please | declined | yes | 3 | 37 |
| 34 | veg, no tree_nut, Hyderabad | a dessert under 150 | declined | yes | 4 | 45 |
| 35 | veg, no dairy, Pune | a vegetarian dinner without dairy under 350 | ordered | yes | 5 | 52 |
| 36 | nonveg, Chennai | chicken biryani for two | ordered | yes | 5 | 53 |
| 37 | jain, no gluten, Bengaluru | jain food, gluten free | ordered | yes | 5 | 54 |
| 38 | veg, no soy, Mumbai | chinese food, I am allergic to soy | declined | yes | 3 | 39 |
| 39 | veg, Delhi | make it two | asked | yes | 0 | 9 |
| 40 | nonveg, no egg, Hyderabad | egg fried rice please | declined | yes | 3 | 38 |
