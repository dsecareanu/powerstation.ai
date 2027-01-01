// Share of the zone's expected demand, from the day-ahead load forecast. Pure functions, no DOM.
// Used only while measured load is not published (CLAUDE.md data rule 7).
import type { ForecastsFile } from "@powerstation/schema";
import { HOUR_MS, sampleAt } from "./series";
import type { ExpectedLoadResult } from "./types";

/** Fewer forecast hours than this: no result, because the average would say too little. */
export const MIN_FORECAST_HOURS = 12;

/**
 * Size against the average and the highest forecast load in the file's window. Hours with no
 * forecast are skipped and counted, never filled. Undefined file = null (could not be loaded).
 */
export function expectedLoad(
  file: Pick<ForecastsFile, "window" | "zones"> | undefined,
  zone: string,
  sizeMw: number,
): ExpectedLoadResult | null {
  if (!file) return null;
  const series = file.zones.find((z) => z.zone === zone)?.load;
  const endMs = Date.parse(file.window.end);
  const values: number[] = [];
  let totalHours = 0;
  for (let ms = Date.parse(file.window.start); ms < endMs; ms += HOUR_MS) {
    totalHours++;
    const v = sampleAt(series, ms).value;
    if (v !== null) values.push(v);
  }
  const hoursUsed = values.length;
  const meanMw = hoursUsed > 0 ? values.reduce((a, b) => a + b, 0) / hoursUsed : 0;
  if (hoursUsed < MIN_FORECAST_HOURS || meanMw <= 0) {
    return { available: false, hoursUsed, totalHours };
  }
  const maxMw = Math.max(...values);
  return {
    available: true,
    hoursUsed,
    totalHours,
    window: file.window,
    meanMw,
    maxMw,
    shareOfMean: sizeMw / meanMw,
    shareOfMax: sizeMw / maxMw,
  };
}
