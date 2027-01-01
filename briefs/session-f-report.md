# Session F report — Place a data center on the map

Date: 2027-01-01. Branch: `ws/f-place-on-map`. Brief: `session-f-place-on-map.md`.

## What exists now

**Part 1, calculator.** "Share of the zone's expected demand" replaces the "No data" block for the load share while generation data is not published. It divides the size by the average and by the highest day-ahead load forecast, and shows how many hours have a forecast. Code: `apps/calculator/src/calc/expectedLoad.ts`. Measured load wins when it is published. Method section, "Copy result" and the attribution list are updated.

**Part 2, map.** "Place a data center here" in the Country panel, with 100 MW, 500 MW, 1 GW, 3 GW or a custom size, a Before / With data center switch, a table per border, and a link that keeps the state (`?dc=RO&mw=1000&hour=...`).

- Rule and limits: `apps/map/src/datacenter.ts` (pure). Link: `url.ts`. Sentences: `placementText.ts`. Panel: `PlacementPanel.tsx`.
- `flows/rolling-30d.json` loads only when a data center is placed.
- Fix: `aggregateCapacity()` leaves out a country direction when one of its zone borders has no published capacity. "How full is this border?" now shows "No data" there instead of a share of a partial capacity (example: Germany to Denmark).

## Assumptions (the brief's three questions were not answered)

1. Borders without published capacity use the highest measured flow of the last 30 days, labelled as that.
2. A load share needs at least 12 forecast hours. Constant `MIN_FORECAST_HOURS`, in both apps.
3. The marker is an ink square with the size beside it.

## Decisions taken in this session

- Country shading follows the switch too. With "Imports and exports", the country and its neighbours show their modelled net position, hatched.
- A border that was at 90% or more before the data center is labelled "already full" in the table. The map mark is the same for both.
- With too few forecast hours the reason gives the count ("Only 9 of 24 hours have a forecast"). "No demand forecast is published" is used only when there is none.
- If the forecast file cannot be loaded, the calculator shows the old reason.
- If the 30-day flows cannot be loaded, countries that need them get no result, and the borders are named.
- Escape clears the selected country, as before. The data center stays until "Remove".
- The hour goes into the link only when the visitor picked it.
- The header link on the map now says "Data center calculator", because placing one is now possible on the map itself.

## Checked

- All checks in `CLAUDE.md`, and `pnpm build:site:demo`. Initial JS: map 32 KB, calculator 19 KB gzipped.
- On a copy of the live files from 2027-01-01: the worked example for Romania matches the brief. At 1 GW, 25 of 35 countries have room in every counted hour; at 3 GW, 9 do. Calculator: Romania 19%, Germany "No data" with the new reason.
- In the browser: "Before" has the same flow labels as the map without a data center; future hour; an hour outside the data; an invalid size; no announcements while playing; no sideways scroll at 375 px.

## Not checked

- Reduced motion was not tested with the system setting on. The feature adds no animation of its own.
- No test with a real screen reader or a real phone. Dark theme was not looked at.

## Notes for other sessions

- The calculator's size list has no 3 GW preset. A 3 GW link from the map opens as "Custom" with 3000.
- `DESIGN.md` does not describe the data center marker and the "full" mark yet.
- Sizes, the 90% threshold and the 12-hour minimum exist in both apps. A shared place for them would need a change in `/packages`.

## Pull requests

The brief asks for two. Part 1 is its own commit, before the map commits, so it can be opened first.
