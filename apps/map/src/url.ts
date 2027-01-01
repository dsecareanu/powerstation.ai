// The placed data center lives in the URL: ?dc=RO&mw=1000&hour=2027-01-01T05:00:00Z
// `dc` is a country code, not a node id ("DE+LU" contains a plus sign).
import { toIso, toMs } from "./data/series";
import { DEFAULT_SIZE_MW, parseSize, type Placement } from "./datacenter";
import type { Model } from "./model";

export interface PlacementLink {
  dc: Placement;
  /** The hour in the link, when the loaded data covers it. */
  hour: number | null;
  /** True when the link names an hour that the loaded data does not cover. */
  hourOutside: boolean;
}

/** Null when the link has no data center, or an unknown country. Invalid values are ignored. */
export function parseLink(search: string, m: Model): PlacementLink | null {
  const q = new URLSearchParams(search);
  const nodeId = m.index.nodeOfCountry.get(q.get("dc") ?? "");
  if (!nodeId) return null;
  const hour = toMs(q.get("hour") ?? "");
  const known = m.hours.includes(hour);
  return {
    dc: { nodeId, mw: parseSize(q.get("mw")) ?? DEFAULT_SIZE_MW },
    hour: known ? hour : null,
    hourOutside: !known && !Number.isNaN(hour),
  };
}

/** Query string with the data center set or removed. Other parameters stay. */
export function buildSearch(
  search: string,
  m: Model,
  dc: Placement | null,
  hour: number | null,
): string {
  const q = new URLSearchParams(search);
  for (const k of ["dc", "mw", "hour"]) q.delete(k);
  if (dc) {
    q.set("dc", m.index.byId.get(dc.nodeId)!.countries[0]!);
    q.set("mw", String(dc.mw));
    if (hour !== null) q.set("hour", toIso(hour));
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}
