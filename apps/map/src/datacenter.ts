// Place a data center on a country: which border flows would change, and which borders fill up.
// Pure functions, no DOM. Worst case: all extra power comes over the country's borders, shared by
// free room. Every result is `modelled`.
import type { FlowsFile } from "@powerstation/schema";
import type { FlowAt } from "./data/metrics";
import { aggregateBorders, type NodeIndex } from "./data/nodes";
import { HOUR_MS, type Point, pointAt } from "./data/series";
import { loadForecastAt, type Model, pairKey } from "./model";

export const SIZE_PRESETS_MW = [100, 500, 1000, 3000] as const;
export const DEFAULT_SIZE_MW = 1000;
/** Same limits as the calculator (apps/calculator/src/state/url.ts). */
export const MIN_SIZE_MW = 1;
export const MAX_SIZE_MW = 10000;

/** At this share of its limit a border counts as full. Same as PRESSURE_THRESHOLD in the calculator. */
export const FULL_SHARE = 0.9;
/** Same as MIN_FORECAST_HOURS in the calculator. */
export const MIN_FORECAST_HOURS = 12;

export const PLACEMENT_METHOD =
  "Extra power shared over the borders by free room. A simple rule, not a grid simulation.";

export interface Placement {
  nodeId: string;
  mw: number;
}

/** Size from text: a whole number within the limits, else null. */
export function parseSize(raw: string | null): number | null {
  if (raw === null || !/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return n >= MIN_SIZE_MW && n <= MAX_SIZE_MW ? n : null;
}

/**
 * Highest measured flow per node direction (key "A>B"), 0 if power never went that way. Stands in
 * for the limit where no capacity is published. It is not a capacity: never label it as one.
 */
export function highestFlows(flows: FlowsFile, index: NodeIndex): Map<string, number> {
  const out = new Map<string, number>();
  for (const b of aggregateBorders(flows, index)) {
    if (b.kind !== "physical") continue;
    let there = 0;
    let back = 0;
    b.series.values.forEach((v, i) => {
      if (v === null || b.series.states[i] !== "measured") return;
      there = Math.max(there, v);
      back = Math.max(back, -v);
    });
    out.set(`${b.from}>${b.to}`, there);
    out.set(`${b.to}>${b.from}`, back);
  }
  return out;
}

export interface BorderChange {
  /** Key of the border pair on the map. */
  key: string;
  neighbour: string;
  /** Measured flow into the country, MW. Negative = export. */
  before: Point & { value: number };
  /** Flow into the country with the data center, MW. */
  after: number;
  limit: number;
  limitSource: "published" | "highest";
  /** The flow into the country is at FULL_SHARE of the limit or more. */
  full: boolean;
  /** It was already full before the data center. */
  fullBefore: boolean;
}

export type PlacementResult =
  /** The hour is not measured yet. */
  | { state: "future" }
  /** These neighbours have no flow value for the hour. */
  | { state: "missing"; neighbours: string[] }
  /** No published capacity for these neighbours, and the 30-day flows could not be used. */
  | { state: "noLimit"; neighbours: string[] }
  | {
      state: "ok";
      borders: BorderChange[];
      /** Net import before and after, MW. Negative = export. */
      netBefore: number;
      netAfter: number;
      /** Part of the size that the borders have no room for, MW. */
      notCovered: number;
    };

export function placementAt(
  m: Model,
  dc: Placement,
  hour: number,
  highest: Map<string, number> | null,
): PlacementResult {
  if (hour >= m.measuredEnd) return { state: "future" };
  const missing: string[] = [];
  const noLimit: string[] = [];
  const rows: (Omit<BorderChange, "after" | "full" | "fullBefore"> & { room: number })[] = [];
  for (const p of m.pairs) {
    const into = p.to === dc.nodeId;
    if (!into && p.from !== dc.nodeId) continue;
    const neighbour = into ? p.from : p.to;
    const flow = p.physical ? pointAt(p.physical.series, hour) : null;
    if (!flow || flow.value === null) {
      missing.push(neighbour);
      continue;
    }
    const dir = `${neighbour}>${dc.nodeId}`;
    const series = m.capacity.get(dir);
    const published = series ? pointAt(series, hour).value : null;
    const limit = published ?? (highest ? (highest.get(dir) ?? 0) : null);
    if (limit === null) {
      noLimit.push(neighbour);
      continue;
    }
    // `|| 0` turns -0 into 0.
    const value = (into ? flow.value : -flow.value) || 0;
    rows.push({
      key: pairKey(p),
      neighbour,
      before: { ...flow, value },
      limit,
      limitSource: published === null ? "highest" : "published",
      // Cutting exports counts as room, so room can be larger than the limit.
      room: Math.max(0, limit - value),
    });
  }
  if (missing.length || (!rows.length && !noLimit.length))
    return { state: "missing", neighbours: missing };
  if (noLimit.length) return { state: "noLimit", neighbours: noLimit };

  const totalRoom = rows.reduce((s, r) => s + r.room, 0);
  const covered = Math.min(dc.mw, totalRoom);
  const borders = rows.map(({ room, ...r }): BorderChange => {
    const after = r.before.value + (totalRoom > 0 ? (covered * room) / totalRoom : 0);
    const isFull = (mw: number) => mw > 0 && mw >= FULL_SHARE * r.limit;
    return { ...r, after, full: isFull(after), fullBefore: isFull(r.before.value) };
  });
  const netBefore = rows.reduce((s, r) => s + r.before.value, 0);
  return {
    state: "ok",
    borders,
    netBefore,
    netAfter: netBefore + covered,
    notCovered: dc.mw - covered,
  };
}

/** The map's flows with the data center: only the changed borders are replaced, as `modelled`. */
export function flowsWithDataCenter(
  flows: FlowAt[],
  dc: Placement,
  result: PlacementResult,
): FlowAt[] {
  if (result.state !== "ok") return flows;
  const byKey = new Map(result.borders.map((b) => [b.key, b]));
  return flows.map((f) => {
    const b = byKey.get(pairKey(f));
    if (!b || b.after === b.before.value) return f;
    const method = b.before.method ? `${PLACEMENT_METHOD} ${b.before.method}` : PLACEMENT_METHOD;
    const value = f.to === dc.nodeId ? b.after : -b.after;
    return { ...f, point: { value, state: "modelled", method } };
  });
}

export interface RoomHours {
  /** Hours before the latest measured hour that have a result. */
  counted: number;
  /** Counted hours when all borders together have room for the whole size. */
  withRoom: number;
  /** Measured hours left out: a flow or a limit is missing. */
  leftOut: number;
  /** Newest hour with a result, or null. */
  newest: number | null;
}

export function roomHours(m: Model, dc: Placement, highest: Map<string, number> | null): RoomHours {
  const out: RoomHours = { counted: 0, withRoom: 0, leftOut: 0, newest: null };
  for (const h of m.hours) {
    if (h >= m.measuredEnd) break;
    const r = placementAt(m, dc, h, highest);
    if (r.state !== "ok") {
      out.leftOut++;
      continue;
    }
    out.counted++;
    out.newest = h;
    if (r.notCovered === 0) out.withRoom++;
  }
  return out;
}

export interface ExpectedShare {
  hoursUsed: number;
  totalHours: number;
  /** Null with fewer than MIN_FORECAST_HOURS hours. */
  average: { mw: number; share: number } | null;
}

/**
 * Size against the average day-ahead demand forecast. An hour counts only when every zone of the
 * country has a value. Hours without a forecast are skipped and counted, never filled.
 */
export function expectedShare(m: Model, dc: Placement): ExpectedShare {
  let hoursUsed = 0;
  let totalHours = 0;
  let sum = 0;
  const w = m.forecastWindow;
  for (let h = w?.start ?? 0; h < (w?.end ?? 0); h += HOUR_MS) {
    totalHours++;
    const v = loadForecastAt(m, dc.nodeId, h).value;
    if (v === null) continue;
    hoursUsed++;
    sum += v;
  }
  const mw = hoursUsed ? sum / hoursUsed : 0;
  const average = hoursUsed >= MIN_FORECAST_HOURS && mw > 0 ? { mw, share: dc.mw / mw } : null;
  return { hoursUsed, totalHours, average };
}
