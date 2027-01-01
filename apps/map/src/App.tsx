// Step 1 — Watch: the map with a timeline.
import type { FeatureCollection, Geometry } from "geojson";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { BorderPanel } from "./BorderPanel";
import { CountryPanel } from "./CountryPanel";
import { clockNow, type DefaultData, load30d, loadDefault, loadFlows30d } from "./data/load";
import { flowsWithDataCenter, highestFlows, type Placement, placementAt } from "./datacenter";
import { Guide } from "./Guide";
import type { LayerId } from "./layers";
import { Legend } from "./Legend";
import { MapView } from "./map/MapView";
import { toggleNode } from "./selection";
import { buildModel, flowsAt, fullestPair, loadForecastAt, openingHour, pairKey } from "./model";
import { AttributionPanel, type AttributionSource, DataDelayedBanner } from "@powerstation/ui";
import { type Limits, PlacementPanel } from "./PlacementPanel";
import { placementSentence } from "./placementText";
import { Timeline } from "./Timeline";
import { buildSearch, parseLink } from "./url";
import "./app.css";

type Geo = FeatureCollection<Geometry, { code: string; name: string }>;

const CALCULATOR_URL = import.meta.env.VITE_CALCULATOR_URL ?? "/calculator/";

const SHAPES_SOURCE: AttributionSource = {
  source: "Natural Earth",
  source_url: "https://www.naturalearthdata.com/",
  license: "Public domain",
  attribution: "Country shapes: Natural Earth 1:50m admin-0 countries, simplified.",
  mock: false,
};

export function App() {
  const [data, setData] = useState<DefaultData | null>(null);
  const [geo, setGeo] = useState<Geo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<"7d" | "30d">("7d");
  const [data30, setData30] = useState<Pick<DefaultData, "flows" | "generation"> | null>(null);
  const [loading30d, setLoading30d] = useState(false);
  const [hourMs, setHourMs] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [layer, setLayer] = useState<LayerId | null>(null);
  const [node, setNode] = useState<string | null>(null);
  const [pair, setPair] = useState<string | null>(null);
  const [tab, setTab] = useState<"country" | "border">("country");
  const [dc, setDc] = useState<Placement | null>(null);
  const [showAfter, setShowAfter] = useState(true);
  const [limits, setLimits] = useState<Limits>({ state: "loading" });
  /** The visitor chose the hour, so it goes into the link. */
  const [hourPicked, setHourPicked] = useState(false);
  const [hourOutside, setHourOutside] = useState(false);
  const linkRead = useRef(false);
  const announced = useRef("");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      setNode(null);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const now = useMemo(() => clockNow(), []);

  useEffect(() => {
    loadDefault().then(setData, (e: Error) => setError(e.message));
    fetch(`${import.meta.env.BASE_URL}countries.geojson`)
      .then((r) => r.json() as Promise<Geo>)
      .then(setGeo, () => setError("Could not load the country shapes."));
  }, []);

  const files = range === "30d" && data30 ? { ...data!, ...data30 } : data;
  const model = useMemo(
    () =>
      files
        ? buildModel(files.zones, files.flows, files.generation, files.capacity, files.forecasts)
        : null,
    [files?.zones, files?.flows, files?.generation, files?.capacity, files?.forecasts],
  );

  // Defaults once the data is in: the newest hour that is (almost) fully reported, fullest border,
  // and renewables only when
  // generation data is published (it is restricted ENTSO-E data).
  useEffect(() => {
    if (!model) return;
    if (!linkRead.current) {
      linkRead.current = true;
      const link = parseLink(location.search, model);
      if (link) {
        setDc(link.dc);
        setNode(link.dc.nodeId);
        setHourOutside(link.hourOutside);
        if (link.hour !== null) setHourPicked(true);
      }
      setHourMs(link?.hour ?? openingHour(model));
    }
    if (layer === null) setLayer(model.hasGeneration ? "renewables" : "netImport");
    if (pair === null) {
      const p = fullestPair(model);
      if (p) setPair(pairKey(p));
    }
  }, [model]);

  // Limits for borders without published capacity: 30 days of flows, only once one is placed.
  const placed = dc !== null;
  useEffect(() => {
    if (!model || !placed || limits.state === "ready") return;
    let live = true;
    setLimits({ state: "loading" });
    loadFlows30d().then(
      (file) =>
        live && setLimits({ state: "ready", file, highest: highestFlows(file, model.index) }),
      () => live && setLimits({ state: "error" }),
    );
    return () => {
      live = false;
    };
  }, [placed, model === null]);

  // Keep the link up to date. Not while playing, and with a delay: browsers limit the call rate.
  useEffect(() => {
    if (!model || playing) return;
    if (!dc && !new URLSearchParams(location.search).has("dc")) return;
    const id = setTimeout(() => {
      const search = buildSearch(location.search, model, dc, hourPicked ? hourMs : null);
      history.replaceState(null, "", location.pathname + search + location.hash);
    }, 300);
    return () => clearTimeout(id);
  }, [model, dc, hourMs, hourPicked, playing]);

  const pickHour = (ms: number) => {
    setHourMs(ms);
    setHourPicked(true);
    setHourOutside(false);
  };

  const onRange = async (r: "7d" | "30d") => {
    if (r === "30d" && !data30) {
      setLoading30d(true);
      try {
        setData30(await load30d(data!.status));
      } catch (e) {
        setError((e as Error).message);
        setLoading30d(false);
        return;
      }
      setLoading30d(false);
    }
    setRange(r);
  };

  if (error)
    return (
      <p class="app-error" role="alert">
        Sorry, the map could not load. {error}
      </p>
    );
  if (!data || !geo || !model || hourMs === null || layer === null)
    return <p class="app-loading">Loading the grid…</p>;

  const index = nearestIndex(model.hours, hourMs);
  const hour = model.hours[index]!;
  const latestIndex = nearestIndex(model.hours, model.measuredEnd - 3_600_000);
  const measured = flowsAt(model, hour);
  const result =
    dc && limits.state !== "loading"
      ? placementAt(model, dc, hour, limits.state === "ready" ? limits.highest : null)
      : null;
  const changed = dc && showAfter && result?.state === "ok" ? result : null;
  const flows = dc && changed ? flowsWithDataCenter(measured, dc, changed) : measured;
  // Read out once per change. While the timeline plays, the text stays as it was.
  if (!dc) announced.current = "";
  else if (!playing && result) announced.current = placementSentence(model, dc, result);
  const sources: AttributionSource[] = [
    data.status,
    data.zones,
    files!.flows,
    files!.generation,
    data.capacity,
    data.forecasts,
    limits.state === "ready" ? limits.file : null,
    SHAPES_SOURCE,
  ].filter((f): f is AttributionSource => f !== null);
  const forecastHere = model.index.nodes.some(
    (n) => loadForecastAt(model, n.id, hour).value !== null,
  );

  return (
    <div class="app">
      <header class="app__header">
        <h1>Watch the grid</h1>
        <p>See how electricity moves between European countries, hour by hour.</p>
        <a class="app__next" href={CALCULATOR_URL}>
          Data center calculator →
        </a>
      </header>
      <DataDelayedBanner status={data.status} now={new Date(now)} />
      <main class="app__main">
        <div class="app__map">
          <MapView
            geo={geo}
            model={model}
            hour={hour}
            flows={flows}
            dataCenter={dc}
            fullBorders={changed ? changed.borders.filter((b) => b.full).map((b) => b.key) : []}
            layer={layer}
            selectedNode={node}
            selectedPair={tab === "border" ? pair : null}
            onSelectNode={(id) => {
              setNode((cur) => toggleNode(cur, id));
              setTab("country");
            }}
            onSelectPair={(k) => {
              setPair(k);
              setTab("border");
            }}
          />
        </div>
        <div class="app__timeline">
          <Timeline
            hours={model.hours}
            index={index}
            latestIndex={latestIndex}
            measuredEnd={model.measuredEnd}
            hasPlanned={model.hasPlanned}
            now={now}
            playing={playing}
            range={range}
            loading30d={loading30d}
            reducedMotion={reducedMotion}
            onIndex={(i) => pickHour(model.hours[i]!)}
            onPlaying={setPlaying}
            onRange={onRange}
          />
        </div>
        <div class="app__legend">
          <Legend
            layer={layer}
            future={hour >= model.measuredEnd}
            hasGeneration={model.hasGeneration}
            hasPlanned={model.hasPlanned}
            forecastHere={forecastHere}
            hasDataCenter={placed}
            onLayer={setLayer}
          />
        </div>
        <aside class="app__side">
          <div class="tabs" role="tablist" aria-label="Details">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "country"}
              onClick={() => setTab("country")}
            >
              Country
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "border"}
              onClick={() => setTab("border")}
            >
              Border
            </button>
          </div>
          {tab === "country" ? (
            <CountryPanel
              model={model}
              nodeId={node}
              hour={hour}
              onSelectNode={setNode}
              onHour={pickHour}
            >
              <PlacementPanel
                model={model}
                nodeId={node}
                hour={hour}
                dc={dc}
                result={result}
                limits={limits}
                showAfter={showAfter}
                hourOutside={hourOutside}
                calculatorUrl={CALCULATOR_URL}
                onPlace={(p) => {
                  setDc(p);
                  setShowAfter(true);
                }}
                onRemove={() => {
                  setDc(null);
                  setHourOutside(false);
                }}
                onShowAfter={setShowAfter}
                onSelectNode={setNode}
                onHour={pickHour}
              />
            </CountryPanel>
          ) : (
            <BorderPanel
              model={model}
              pairKey={pair}
              hour={hour}
              onSelectPair={setPair}
              onHour={pickHour}
            />
          )}
        </aside>
      </main>
      <p class="ps-visually-hidden" role="status">
        {announced.current}
      </p>
      <footer class="app__footer">
        <Guide />
        <AttributionPanel files={sources} />
      </footer>
    </div>
  );
}

function nearestIndex(hours: number[], ms: number): number {
  const i = hours.findIndex((h) => h >= ms);
  if (i === -1) return hours.length - 1;
  if (i > 0 && ms - hours[i - 1]! < hours[i]! - ms) return i - 1;
  return i;
}

function useMediaQuery(q: string): boolean {
  const [match, setMatch] = useState(() => matchMedia(q).matches);
  useEffect(() => {
    const m = matchMedia(q);
    const on = () => setMatch(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [q]);
  return match;
}
