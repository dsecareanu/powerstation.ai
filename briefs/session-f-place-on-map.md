# Session F brief — Place a data center on the map

Branch: `ws/f-place-on-map`. Worktree: `.worktrees/ws-f-place-on-map`.
Owns: `/apps/map`, and the load share change in `/apps/calculator` (Part 1).
Read first: `CLAUDE.md`, `DESIGN.md`, `briefs/README.md`, `briefs/session-c-report.md`, `briefs/session-b-report.md`.

## Goal

A visitor picks a country and a size, and sees on the map which border flows would change and which borders would fill up. The calculator also stops showing "No data" for the load share where we already publish a demand forecast.

## Why

- The map only shows what happened. The calculator answers "what if", but away from the map.
- On the live calculator (checked 2027-01-01, Romania, 1 GW), load share, import hours, carbon and extra source all show "No data". They need ENTSO-E data we may not publish yet (`CLAUDE.md`, data rule 7).
- Everything in this brief uses files that are already public: flows, capacity, load forecast, zones.

## Part 1 — Load share fix (calculator, first PR)

Today `calculate()` returns `load: null` when the generation file is missing. Use the day-ahead load forecast instead.

1. Load `v1/forecasts/next-24h.json` as an optional file. If it fails, the page works as it does today.
2. When generation is missing and the zone has enough forecast hours, show: size ÷ average forecast load, and size ÷ highest forecast load.
3. Title: "Share of the zone's expected demand". Badge: `modelled`. Method text: "size divided by the day-ahead demand forecast for the next 24 hours. This is a forecast, not measured demand, and it does not follow the period you picked."
4. Always show the hours used, for example "16 of 24 hours have a forecast". Skip missing hours. Never fill them.
5. Fewer than 12 hours with a value: keep "No data", with the reason "No demand forecast is published for this zone." (12 is a proposal, see Questions.)
6. When generation data is published later, the measured load result wins. Do not show both.
7. Update the Method section, the "Copy result" text and the attribution list.

Coverage on 2027-01-01 07:18 UTC: 44 of 49 zones are in the file, and 27 of them had all 24 hours. The other 17 had 15 to 17 hours, mostly because the next day was not published yet. Not in the file: DE-LU, GB, IE-SEM, MT, UA. Missing night hours push the average up, so the hour count must be visible.

The other three "No data" results stay as they are. Do not estimate them.

## Part 2 — Place a data center (map, second PR)

### What the visitor does

1. Selects a country, as today (click, tap, keyboard or the list).
2. Presses "Place a data center here" in the Country panel.
3. Picks a size: 100 MW, 500 MW, 1 GW, 3 GW or custom (1 to 10,000 MW, the same limits as the calculator).
4. Switches between "Before" and "With data center". Moves or plays the timeline, and the result follows the hour.
5. Presses "Remove" to go back to the plain map. Escape keeps its current behaviour.

Do not make drag and drop the only way to place it.

### What the map shows

- A marker on the chosen country, with the size as text.
- The borders of that country only: changed flows use the `modelled` line style that exists already. Dots grow or shrink to the new MW. A flow can turn around.
- A border at 90% or more of its limit gets a visible mark and the word "full" in its label. Colour is never the only signal. Use the same 90% as `PRESSURE_THRESHOLD` in the calculator.
- All other flows stay as measured.

### What the panel shows

- One sentence first, for example: "At this hour, Romania would go from exporting 598 MW to importing 402 MW."
- The homes comparison from `@powerstation/ui`.
- Share of expected demand, with the Part 1 rules. For a country with several zones, every zone needs a value for an hour to count.
- One row per border: flow before, flow after, limit, and where the limit comes from.
- "Hours in this view when all borders together have room for it: X of Y." Count measured hours with complete data only, and show how many were left out.
- A link to the calculator: `/calculator/?country=<code>&size=<MW>`.
- The limits text below. Visible, not behind a click.

### Calculation

Worst case, as in the calculator: all the extra power comes over the borders. For one country, one hour and a data center of `D` MW:

```
flow[n]  = measured net flow from neighbour n into the country (negative = export)
limit[n] = published day-ahead capacity from n into the country
           else the highest measured flow from n into the country in the last 30 days (0 if none)
room[n]  = max(0, limit[n] - flow[n])
S        = sum of room
extra[n] = min(D, S) * room[n] / S      (0 when S = 0)
after[n] = flow[n] + extra[n]
not covered = max(0, D - S)
```

- Cutting exports counts as room. That is why `room` can be larger than `limit`.
- `extra[n]` can never pass `room[n]`, so no border goes over its limit because of the data center.
- If `D > S`, show "not covered" in MW and say: "The borders do not have room for all of it. The rest would have to come from power plants inside the country." Never say "blackout".
- If one border has no flow value for the hour, the result for that hour is `missing` (strict sums, decided 2026-11-25).
- Hours after the latest measured hour have no measured flows. Show "Move back to a measured hour to see the effect" and no numbers.
- Every changed value is `modelled`, with this method text: "Extra power shared over the borders by free room. A simple rule, not a grid simulation."

**The 30-day limit.** Only 78 of 152 country-to-country directions have published capacity (2027-01-01). Central Europe and the Nordics mostly use flow-based coupling, which publishes no single figure. Label the fallback "highest flow in the last 30 days", never "capacity". It needs `flows/rolling-30d.json` (about 140 KB gzipped): load it only when a data center is placed.

**Partly published borders.** Germany–Denmark has a figure for DK1 and none for DK2. Treat a direction as published only when every zone border in it has a figure, else use the fallback. `aggregateCapacity()` in `apps/map/src/model.ts` now sums only the published parts, so "How full is this border?" compares the whole flow with part of the capacity. Fix it in this PR and add a test.

### Worked example (use it as a unit test)

Romania, 1,000 MW, 2027-01-01T05:00Z, live files. MW, rounded:

| Neighbour | Flow in | Limit | Source of limit | Room | Extra | After |
| --------- | ------- | ----- | --------------- | ---- | ----- | ----- |
| Bulgaria  | -1218   | 1900  | published       | 3118 | 554   | -664  |
| Hungary   | 523     | 1253  | 30-day high     | 730  | 130   | 653   |
| Serbia    | -456    | 800   | published       | 1256 | 223   | -233  |
| Ukraine   | 553     | 1073  | 30-day high     | 520  | 92    | 645   |

Net: 598 MW export becomes 402 MW import. Put these numbers in the test itself. Do not commit live data files.

The same rule over 30 days of live data gives a result for all 35 countries on the map. At 1 GW, 28 of them have room in every counted hour. At 3 GW, 10 do. So 1 GW often looks undramatic, and that is a valid result: do not tune the rule to make it look worse. It is also why 3 GW is in the size list.

### Link

Keep the state in the URL: `?dc=RO&mw=1000`, plus `&hour=<ISO>` when the visitor picked an hour. Use a country code, not the node id (`DE+LU` contains a plus sign). If the hour is outside the data window, open the default hour and say so. Ignore invalid values.

## Text that must be on the page

- "This is a simplified estimate for a whole country. It is not a grid simulation."
- "Real power flows follow the physics of the whole network, so other borders would change too."
- "It does not show whether the neighbours have power to spare, or whether a specific site can connect."

For Italy, Norway, Sweden and Denmark, add: "Limits between zones inside the country are not included."

## Out of scope

- Colouring every country by how often a data center fits, fixing measures (pausing, batteries, splitting), switching off a cable, missions and score.
- Home batteries and electricity prices.
- More than one data center at a time.
- Schema or pipeline changes. If you need one, write it in the PR description.
- New shared components in `/packages/ui`. Request them in the PR description.

## Questions for Daniel (ask all at once, before you build)

1. Fallback limit: is "highest flow in the last 30 days" acceptable, or should borders without published capacity give no result? Proposal: accept it, labelled. Without it, most of Central Europe and the Nordics cannot be used.
2. Minimum of 12 forecast hours for the load share: OK?
3. Marker: an ink square with the size next to it. Yellow is already used for "now", and `DESIGN.md` allows one highlight per screen. OK?

## Acceptance criteria

- Part 1: Romania shows a load share on live data. Germany shows "No data" with the new reason.
- The calculation is a pure function with unit tests: the worked example, `D > S`, `S = 0`, a missing border value, a flow above its limit, a partly published border, and a future hour.
- "Before" shows exactly the same values as the map without a data center.
- Works at 375 px, with keyboard only, and with reduced motion (the change is readable without moving dots). Changes are announced to screen readers once, not on every timeline step while playing.
- Initial JS stays under 200 KB gzipped. The first view makes no new data requests.
- All checks in `CLAUDE.md` pass, and `pnpm build:site:demo` works.
- Two PRs, Part 1 first. The orchestrator merges.
- Report: `briefs/session-f-report.md`.
