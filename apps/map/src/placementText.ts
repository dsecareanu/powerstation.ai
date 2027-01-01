// Sentences about the placed data center, for the panel and for screen readers. Pure functions.
import { formatPower } from "@powerstation/ui";
import type { Placement, PlacementResult } from "./datacenter";
import type { Model } from "./model";

/** "importing 402 MW" / "exporting 598 MW" */
const direction = (mw: number): string =>
  `${mw < 0 ? "exporting" : "importing"} ${formatPower(Math.abs(mw))}`;

/** "1.2 GW out" / "653 MW in" */
export const inOut = (mw: number): string =>
  Math.round(mw) === 0 ? formatPower(0) : `${formatPower(Math.abs(mw))} ${mw < 0 ? "out" : "in"}`;

export function nameList(m: Model, ids: string[]): string {
  return new Intl.ListFormat("en-GB").format(ids.map((id) => m.index.byId.get(id)!.name));
}

/** The result in one sentence. */
export function placementSentence(m: Model, dc: Placement, r: PlacementResult): string {
  const name = m.index.byId.get(dc.nodeId)!.name;
  switch (r.state) {
    case "future":
      return "Move back to a measured hour to see the effect.";
    case "missing":
      return r.neighbours.length
        ? `No result for this hour: no flow value for the border with ${nameList(m, r.neighbours)}.`
        : `No result: there is no flow data for the borders of ${name}.`;
    case "noLimit":
      return `No result: no capacity is published for the border with ${nameList(m, r.neighbours)}, and the flows of the last 30 days could not be loaded.`;
    case "ok":
      return r.netAfter === r.netBefore
        ? `At this hour, the borders of ${name} have no room for more power.`
        : `At this hour, ${name} would go from ${direction(r.netBefore)} to ${direction(r.netAfter)}.`;
  }
}
