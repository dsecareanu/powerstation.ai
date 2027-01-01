// Share of expected demand: the day-ahead load forecast stands in while measured load is missing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { render } from "preact-render-to-string";
import type { FlowsFile, ForecastsFile, GenerationFile } from "@powerstation/schema";
import { runZone } from "../src/App";
import { expectedLoad, MIN_FORECAST_HOURS } from "../src/calc/expectedLoad";
import { ResultColumn } from "../src/components/ResultColumn";
import { FORECAST_MISSING_REASON, GENERATION_MISSING_REASON } from "../src/format";
import { summarise, summariseZone } from "../src/state/summary";
import { readFixture, series, windowOf } from "./helpers";

const flows = readFixture<FlowsFile>("flows/rolling-7d.json");
const generation = readFixture<GenerationFile>("generation/rolling-7d.json");
const forecasts = readFixture<ForecastsFile>("forecasts/next-24h.json");

/** A 24-hour forecast file with one zone. Hours after the values have no forecast. */
const file = (values: (number | null)[], zone = "XX") => ({
  window: windowOf(24),
  zones: [{ zone, load: series(values), generation: {} }] as ForecastsFile["zones"],
});

const run = (zone: string, f: ForecastsFile | undefined, gen?: GenerationFile) =>
  runZone(
    zone,
    1000,
    { generation: gen, flows },
    { capacity: undefined, emissionFactors: undefined, datacenters: undefined, forecasts: f },
  )!;

const html = (r: ReturnType<typeof run>) =>
  render(
    <ResultColumn
      heading="Zone"
      countryCode="RO"
      countryName="Romania"
      result={r}
      emissionFactors={undefined}
      mock={false}
    />,
  );

test("size divided by the average and by the highest forecast load", () => {
  const r = expectedLoad(
    file([...Array<number>(12).fill(4000), ...Array<number>(12).fill(6000)]),
    "XX",
    1000,
  );
  assert.ok(r?.available);
  assert.equal(r.meanMw, 5000);
  assert.equal(r.maxMw, 6000);
  assert.equal(r.shareOfMean, 0.2);
  assert.equal(r.shareOfMax, 1000 / 6000);
  assert.deepEqual([r.hoursUsed, r.totalHours], [24, 24]);
});

test("missing hours are skipped and counted, never filled", () => {
  const r = expectedLoad(file([null, null, ...Array<number>(16).fill(5000)]), "XX", 1000);
  assert.ok(r?.available);
  assert.equal(r.meanMw, 5000);
  assert.deepEqual([r.hoursUsed, r.totalHours], [16, 24]);
});

test("fewer than the minimum hours, or a zone that is not in the file: no result", () => {
  const enough = expectedLoad(file(Array<number>(MIN_FORECAST_HOURS).fill(5000)), "XX", 1000);
  assert.equal(enough?.available, true);
  const few = expectedLoad(file(Array<number>(MIN_FORECAST_HOURS - 1).fill(5000)), "XX", 1000);
  assert.deepEqual(few, { available: false, hoursUsed: 11, totalHours: 24 });
  assert.deepEqual(expectedLoad(file([5000]), "YY", 1000), {
    available: false,
    hoursUsed: 0,
    totalHours: 24,
  });
  assert.equal(expectedLoad(undefined, "XX", 1000), null);
});

test("generation 404 with a forecast: the page and the copied text show the share and its hours", () => {
  const r = run("RO", forecasts); // the fixture leaves 6 of 24 hours out for Romania
  assert.ok(r.expectedLoad?.available);
  assert.equal(r.load, null);
  const page = html(r);
  assert.match(page, /Share of the zone.{1,6}s expected demand/);
  assert.match(page, /18 of 24 hours have a forecast/);
  assert.match(page, /This is a forecast, not measured demand/);
  // Imports, carbon and extra source stay missing.
  assert.equal(page.split(GENERATION_MISSING_REASON).length - 1, 3);

  const text = summariseZone({ name: "Romania", result: r, homesText: "x" });
  assert.match(text, /Share of expected demand: .* 18 of 24 hours have a forecast/);
  assert.match(text, /- Imports, carbon intensity and likely extra source: no data/);
  const all = summarise([{ name: "Romania", result: r, homesText: "x" }], "link", "7 days", false);
  assert.match(all, /expected demand uses the day-ahead forecast/);
});

test("generation 404 and no forecast for the zone: No data, with the forecast reason", () => {
  const r = run("DE-LU", {
    ...forecasts,
    zones: forecasts.zones.filter((z) => z.zone !== "DE-LU"),
  });
  const page = html(r);
  assert.equal(r.expectedLoad?.available, false);
  assert.ok(page.includes(FORECAST_MISSING_REASON));
  assert.equal(page.match(/data-state="missing"/g)?.length, 5);
  assert.ok(
    summariseZone({ name: "DE", result: r, homesText: "x" }).includes(FORECAST_MISSING_REASON),
  );
});

test("measured load wins: the forecast is not used when generation data is published", () => {
  const r = run("RO", forecasts, generation);
  assert.ok(r.load);
  assert.equal(r.expectedLoad, null);
  assert.doesNotMatch(html(r), /expected demand/);
});
