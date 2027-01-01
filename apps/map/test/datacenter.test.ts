// Place a data center: the sharing rule, its limits, the map flows and the link.
import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  CapacityFile,
  DataState,
  FlowsFile,
  ForecastsFile,
  TimeSeries,
  ZonesFile,
} from "@powerstation/schema";
import { SCHEMA_VERSION } from "@powerstation/schema";
import { HOUR_MS, toMs } from "../src/data/series";
import {
  expectedShare,
  flowsWithDataCenter,
  highestFlows,
  parseSize,
  placementAt,
  type PlacementResult,
  roomHours,
} from "../src/datacenter";
import { borderUseAt, buildModel, flowsAt, type Model, netPhysicalAt } from "../src/model";
import { buildSearch, parseLink } from "../src/url";

const T0 = "2027-01-01T05:00:00Z";
const t = (h: number) => toMs(T0) + h * HOUR_MS;
const iso = (h: number) => new Date(t(h)).toISOString().replace(".000Z", "Z");

const envelope = {
  schema_version: SCHEMA_VERSION,
  generated_at: T0,
  mock: true,
  source: "test",
  license: "AGPL-3.0-only",
  attribution: "test",
};

/** Zone id → countries. */
const ZONES: Record<string, [string, ...string[]]> = {
  RO: ["RO"],
  BG: ["BG"],
  HU: ["HU"],
  RS: ["RS"],
  UA: ["UA"],
  "DE-LU": ["DE", "LU"],
  DK1: ["DK"],
  DK2: ["DK"],
};
const codes = [...new Set(Object.values(ZONES).flat())];
const zones: ZonesFile = {
  ...envelope,
  dataset: "zones",
  zones: Object.entries(ZONES).map(([id, countries]) => ({
    id,
    name: id,
    countries,
    centroid: { lat: 50, lon: 10 },
    neighbours: [],
  })),
  countries: codes.map((code) => ({
    code,
    name: code,
    zones: Object.keys(ZONES).filter((z) => ZONES[z]!.includes(code)) as [string, ...string[]],
  })),
};

const series = (values: (number | null)[], state: DataState = "measured"): TimeSeries => ({
  start: T0,
  resolution: "PT1H",
  unit: "MW",
  values,
  states: values.map((v) => (v === null ? "missing" : state)),
});

type Rows = Record<string, (number | null)[]>;
const ends = (key: string) => key.split(">") as [string, string];

const flowsFile = (rows: Rows, hours = 1): FlowsFile => ({
  ...envelope,
  dataset: "flows",
  window: { start: T0, end: iso(hours) },
  borders: Object.entries(rows).map(([k, v]) => ({
    from_zone: ends(k)[0],
    to_zone: ends(k)[1],
    kind: "physical",
    series: series(v),
  })),
});
const capacityFile = (rows: Rows): CapacityFile => ({
  ...envelope,
  dataset: "capacity",
  window: { start: T0, end: iso(1) },
  borders: Object.entries(rows).map(([k, v]) => ({
    from_zone: ends(k)[0],
    to_zone: ends(k)[1],
    series: series(v, "planned"),
  })),
});

const RO = { nodeId: "RO", mw: 1000 };
const model = (flows: Rows, capacity: Rows = {}, hours = 1): Model =>
  buildModel(zones, flowsFile(flows, hours), null, capacityFile(capacity));

function ok(r: PlacementResult) {
  assert.equal(r.state, "ok");
  return r as Extract<PlacementResult, { state: "ok" }>;
}

// Live files, 2027-01-01T05:00Z. Hungary and Ukraine publish no capacity into Romania.
const live = model(
  { "BG>RO": [-1218], "HU>RO": [523], "RO>RS": [456], "RO>UA": [-553] },
  { "BG>RO": [1900], "RO>BG": [1700], "RS>RO": [800], "RO>RS": [800] },
);
const liveHigh = new Map([
  ["HU>RO", 1253],
  ["UA>RO", 1073],
]);

test("worked example: 1 GW in Romania turns an export of 598 MW into an import of 402 MW", () => {
  const r = ok(placementAt(live, RO, t(0), liveHigh));
  const row = (id: string) => {
    const b = r.borders.find((x) => x.neighbour === id)!;
    return [b.before.value, b.limit, b.limitSource, Math.round(b.after), b.full];
  };
  assert.deepEqual(row("BG"), [-1218, 1900, "published", -664, false]);
  assert.deepEqual(row("HU"), [523, 1253, "highest", 653, false]);
  assert.deepEqual(row("RS"), [-456, 800, "published", -233, false]);
  assert.deepEqual(row("UA"), [553, 1073, "highest", 645, false]);
  assert.equal(r.netBefore, -598);
  assert.equal(r.netAfter, 402);
  assert.equal(r.notCovered, 0);
});

test("D > S: every border fills up to its limit and the rest is not covered", () => {
  const r = ok(placementAt(live, { nodeId: "RO", mw: 10000 }, t(0), liveHigh));
  for (const b of r.borders) {
    assert.ok(Math.abs(b.after - b.limit) < 1e-6, b.neighbour);
    assert.equal(b.full, true);
  }
  assert.equal(r.notCovered, 10000 - (3118 + 730 + 1256 + 520));
});

test("S = 0: nothing changes and nothing is covered", () => {
  const m = model({ "BG>RO": [500] }, { "BG>RO": [500], "RO>BG": [500] });
  const r = ok(placementAt(m, RO, t(0), null));
  assert.equal(r.borders[0]!.after, 500);
  assert.equal(r.notCovered, 1000);
  const flows = flowsAt(m, t(0));
  assert.deepEqual(flowsWithDataCenter(flows, RO, r), flows);
});

test("a flow above its limit gets no extra power", () => {
  const m = model(
    { "BG>RO": [900], "HU>RO": [0] },
    { "BG>RO": [600], "RO>BG": [600], "HU>RO": [2000], "RO>HU": [2000] },
  );
  const r = ok(placementAt(m, RO, t(0), null));
  assert.deepEqual(
    r.borders.map((b) => [b.neighbour, b.after, b.full, b.fullBefore]),
    [
      ["BG", 900, true, true],
      ["HU", 1000, false, false],
    ],
  );
});

test("a border without a flow value makes the hour missing", () => {
  const m = model({ "BG>RO": [null, 100], "HU>RO": [5, 5] }, {}, 2);
  assert.deepEqual(placementAt(m, RO, t(0), liveHigh), { state: "missing", neighbours: ["BG"] });
});

test("no published capacity and no 30-day flows: no result, the borders are named", () => {
  assert.deepEqual(placementAt(live, RO, t(0), null), {
    state: "noLimit",
    neighbours: ["HU", "UA"],
  });
});

test("an hour after the latest measured hour has no result", () => {
  const m = model({ "BG>RO": [1] }, {}, 3);
  assert.deepEqual(placementAt(m, RO, t(1), liveHigh), { state: "future" });
});

test("partly published border: its capacity is not used, here or in 'How full is this border?'", () => {
  const flows = { "DE-LU>DK1": [-900], "DE-LU>DK2": [-500] };
  const DK = { nodeId: "DE+LU", mw: 100 };
  const partly = model(flows, { "DK1>DE-LU": [2500], "DE-LU>DK1": [2500] });
  assert.equal(borderUseAt(partly, partly.pairs[0]!, t(0)).share.state, "missing");
  const high = highestFlows(flowsFile(flows), partly.index);
  const r = ok(placementAt(partly, DK, t(0), high));
  assert.deepEqual([r.borders[0]!.limit, r.borders[0]!.limitSource], [1400, "highest"]);

  const whole = model(flows, { "DK1>DE-LU": [2500], "DK2>DE-LU": [1000] });
  assert.equal(borderUseAt(whole, whole.pairs[0]!, t(0)).share.value, 1400 / 3500);
  assert.equal(ok(placementAt(whole, DK, t(0), high)).borders[0]!.limitSource, "published");
});

test("highest flow: measured hours only, per direction, 0 if power never went that way", () => {
  const f = flowsFile({ "BG>RO": [300, 700, 9000, null], "HU>RO": [-50, 20, -80, 0] });
  f.borders[0]!.series.states[2] = "modelled";
  const high = highestFlows(f, live.index);
  assert.equal(high.get("BG>RO"), 700);
  assert.equal(high.get("RO>BG"), 0);
  assert.equal(high.get("HU>RO"), 20);
  assert.equal(high.get("RO>HU"), 80);
});

test("map flows: only the country's borders change, as modelled, and the sum matches the panel", () => {
  const m = model(
    { "BG>RO": [-1218], "HU>RO": [523], "RO>RS": [456], "RO>UA": [-553], "HU>RS": [77] },
    { "BG>RO": [1900], "RS>RO": [800] },
  );
  const before = flowsAt(m, t(0));
  const r = ok(placementAt(m, RO, t(0), liveHigh));
  const after = flowsWithDataCenter(before, RO, r);
  let net = 0;
  after.forEach((f, i) => {
    if (f.from !== "RO" && f.to !== "RO") return assert.equal(f, before[i]);
    assert.equal(f.point.state, "modelled");
    assert.ok(f.point.method);
    net += f.to === "RO" ? f.point.value! : -f.point.value!;
  });
  assert.ok(Math.abs(net - r.netAfter) < 1e-6);
  // The measured flows are untouched: "Before" shows the same values as without a data center.
  assert.deepEqual(before, flowsAt(m, t(0)));
  assert.equal(netPhysicalAt(m, "RO", t(0)).value, r.netBefore);
});

test("hours with room: complete measured hours only, the rest is counted as left out", () => {
  const cap = { "BG>RO": [1000, 1000, 1000, 1000], "RO>BG": [1000, 1000, 1000, 1000] };
  const m = model({ "BG>RO": [0, 500, null, -200] }, cap, 6);
  assert.deepEqual(roomHours(m, RO, null), {
    counted: 3,
    withRoom: 2,
    leftOut: 1,
    newest: t(3),
  });
});

test("share of expected demand: every zone needs a value, and at least 12 hours", () => {
  const forecast = (rows: Rows): ForecastsFile => ({
    ...envelope,
    dataset: "forecasts",
    window: { start: T0, end: iso(24) },
    zones: Object.entries(rows).map(([zone, v]) => ({
      zone,
      load: series(v, "planned"),
      generation: {},
    })),
  });
  const fill = (n: number, v: number) => Array<number>(n).fill(v);
  const at = (rows: Rows) =>
    expectedShare(buildModel(zones, flowsFile({ "DE-LU>DK1": [1] }), null, null, forecast(rows)), {
      nodeId: "DK",
      mw: 1000,
    });
  assert.deepEqual(at({ DK1: fill(24, 3000), DK2: fill(16, 2000) }), {
    hoursUsed: 16,
    totalHours: 24,
    average: { mw: 5000, share: 0.2 },
  });
  assert.equal(at({ DK1: fill(24, 3000), DK2: fill(11, 2000) }).average, null);
  assert.equal(at({ DK1: fill(24, 3000) }).average, null);
  assert.deepEqual(expectedShare(live, RO), { hoursUsed: 0, totalHours: 0, average: null });
});

test("size text: whole numbers from 1 to 10,000", () => {
  assert.equal(parseSize("3000"), 3000);
  for (const bad of [null, "", "0", "10001", "1.5", "-5", "1e3"])
    assert.equal(parseSize(bad), null);
});

test("link: country code in, node out; the round trip keeps other parameters", () => {
  const dc = { nodeId: "DE+LU", mw: 3000 };
  const search = buildSearch("?now=x&dc=RO&mw=5", live, dc, t(0));
  assert.equal(search, "?now=x&dc=DE&mw=3000&hour=2027-01-01T05%3A00%3A00Z");
  assert.deepEqual(parseLink(search, live), { dc, hour: t(0), hourOutside: false });
  assert.deepEqual(parseLink("?dc=LU&mw=3000", live)?.dc, dc);
  assert.equal(buildSearch(search, live, null, t(0)), "?now=x");
  assert.equal(buildSearch("?dc=RO&mw=5", live, null, null), "");
});

test("link: invalid values are ignored, an hour outside the data is reported", () => {
  assert.equal(parseLink("", live), null);
  assert.equal(parseLink("?dc=ZZ&mw=100", live), null);
  assert.deepEqual(parseLink("?dc=RO&mw=abc&hour=soon", live), {
    dc: RO,
    hour: null,
    hourOutside: false,
  });
  assert.equal(parseLink("?dc=RO&hour=2026-01-01T00:00:00Z", live)?.hourOutside, true);
});
