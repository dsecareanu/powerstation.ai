// "Place a data center here": size, before/after switch, and what would change on the borders.
import type { FlowsFile } from "@powerstation/schema";
import {
  DataStateBadge,
  describePowerInHomes,
  formatPower,
  type HomesTextOptions,
} from "@powerstation/ui";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  type BorderChange,
  DEFAULT_SIZE_MW,
  expectedShare,
  MAX_SIZE_MW,
  MIN_SIZE_MW,
  parseSize,
  type Placement,
  PLACEMENT_METHOD,
  type PlacementResult,
  roomHours,
  SIZE_PRESETS_MW,
} from "./datacenter";
import { formatHour, formatPercent } from "./format";
import type { Model } from "./model";
import { inOut, placementSentence } from "./placementText";

/** 30-day flows, for the limits of borders without published capacity. */
export type Limits =
  | { state: "loading" }
  | { state: "error" }
  | { state: "ready"; file: FlowsFile; highest: Map<string, number> };

interface Props {
  model: Model;
  /** The selected country, or null. */
  nodeId: string | null;
  hour: number;
  /** The placed data center: one at a time, maybe in another country than the selected one. */
  dc: Placement | null;
  /** Null while the limits load. */
  result: PlacementResult | null;
  limits: Limits;
  showAfter: boolean;
  /** The link named an hour that the data does not cover. */
  hourOutside: boolean;
  calculatorUrl: string;
  onPlace: (dc: Placement) => void;
  onRemove: () => void;
  onShowAfter: (on: boolean) => void;
  onSelectNode: (id: string) => void;
  onHour: (ms: number) => void;
}

export function PlacementPanel(props: Props) {
  const { model, nodeId, dc } = props;
  const placeRef = useRef<HTMLButtonElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  // The pressed button disappears, so focus moves to what replaced it. Only after a press.
  const moveFocus = useRef(false);
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    (titleRef.current ?? placeRef.current)?.focus();
  }, [dc]);

  const remove = () => {
    moveFocus.current = true;
    props.onRemove();
  };

  if (dc && dc.nodeId === nodeId) {
    return <Placed {...props} dc={dc} titleRef={titleRef} onRemove={remove} />;
  }
  if (!dc && !nodeId) return null;
  const other = dc ? model.index.byId.get(dc.nodeId)!.name : "";
  return (
    <section class="place" aria-label="Place a data center">
      {nodeId ? (
        <button
          ref={placeRef}
          type="button"
          class="place__primary"
          onClick={() => {
            moveFocus.current = true;
            props.onPlace({ nodeId, mw: dc?.mw ?? DEFAULT_SIZE_MW });
          }}
        >
          Place a data center here
        </button>
      ) : null}
      {dc ? (
        <>
          <p class="panel__note">
            Your {formatPower(dc.mw)} data center is in {other}.
          </p>
          <div class="place__row">
            <button type="button" onClick={() => props.onSelectNode(dc.nodeId)}>
              Show {other}
            </button>
            <button type="button" onClick={remove}>
              Remove
            </button>
          </div>
        </>
      ) : null}
    </section>
  );
}

function Placed(props: Props & { dc: Placement; titleRef: preact.RefObject<HTMLHeadingElement> }) {
  const { model, dc, result, limits } = props;
  const node = model.index.byId.get(dc.nodeId)!;
  const highest = limits.state === "ready" ? limits.highest : null;
  const room = useMemo(() => roomHours(model, dc, highest), [model, dc, highest]);
  const demand = useMemo(() => expectedShare(model, dc), [model, dc]);
  const homes: HomesTextOptions =
    node.countries.length === 1 ? { countryCode: node.countries[0], countryName: node.name } : {};
  const newest = room.newest;
  const calculator = new URLSearchParams({ country: node.countries[0]!, size: String(dc.mw) });

  return (
    <section class="place" aria-labelledby="place-title">
      <h3 id="place-title" ref={props.titleRef} tabIndex={-1}>
        {formatPower(dc.mw)} data center in {node.name}
      </h3>
      {props.hourOutside ? (
        <p class="panel__note" role="note">
          The hour in this link is outside the data on this page. You see the default hour.
        </p>
      ) : null}
      <SizeField
        key={dc.nodeId}
        value={dc.mw}
        onChange={(mw) => props.onPlace({ nodeId: dc.nodeId, mw })}
      />
      <p class="panel__note">It would use {describePowerInHomes(dc.mw, homes)}.</p>
      <div class="place__row" role="group" aria-label="Flows on the map">
        <button
          type="button"
          aria-pressed={!props.showAfter}
          onClick={() => props.onShowAfter(false)}
        >
          Before
        </button>
        <button
          type="button"
          aria-pressed={props.showAfter}
          onClick={() => props.onShowAfter(true)}
        >
          With data center
        </button>
      </div>

      {!result ? <p>Loading the limits of the borders…</p> : null}
      {result ? <p class="place__result">{placementSentence(model, dc, result)}</p> : null}
      {result && result.state !== "ok" && newest !== null ? (
        <p>
          <button type="button" onClick={() => props.onHour(newest)}>
            Go to {formatHour(newest)}
          </button>
        </p>
      ) : null}
      {result?.state === "ok" ? (
        <>
          <p>
            <DataStateBadge state="modelled" method={PLACEMENT_METHOD} />
          </p>
          {Math.round(result.notCovered) > 0 ? (
            <p>
              <strong>Not covered: {formatPower(result.notCovered)}.</strong> The borders do not
              have room for all of it. The rest would have to come from power plants inside the
              country.
            </p>
          ) : null}
          <Borders model={model} borders={result.borders} />
        </>
      ) : null}

      {result && room.counted > 0 ? (
        <p>
          Hours in this view when all borders together have room for it:{" "}
          <strong>
            {room.withRoom} of {room.counted}
          </strong>
          .{" "}
          {room.leftOut > 0
            ? `${room.leftOut} measured ${room.leftOut === 1 ? "hour is" : "hours are"} left out: a value is missing.`
            : ""}
        </p>
      ) : null}
      <Demand demand={demand} />

      <div class="panel__note">
        <p>This is a simplified estimate for a whole country. It is not a grid simulation.</p>
        <p>
          Real power flows follow the physics of the whole network, so other borders would change
          too.
        </p>
        <p>
          It does not show whether the neighbours have power to spare, or whether a specific site
          can connect.
        </p>
        {node.zones.length > 1 ? (
          <p>Limits between zones inside the country are not included.</p>
        ) : null}
      </div>
      <p>
        <a class="app__next" href={`${props.calculatorUrl}?${calculator}`}>
          Open it in the calculator →
        </a>
      </p>
      <button type="button" onClick={props.onRemove}>
        Remove
      </button>
    </section>
  );
}

function Borders(props: { model: Model; borders: BorderChange[] }) {
  return (
    <table class="place__table">
      <caption>Power on each border, in or out of the country</caption>
      <thead>
        <tr>
          <th scope="col">Border</th>
          <th scope="col">Before</th>
          <th scope="col">With data center</th>
          <th scope="col">Limit in</th>
        </tr>
      </thead>
      <tbody>
        {props.borders.map((b) => (
          <tr key={b.key}>
            <th scope="row">{props.model.index.byId.get(b.neighbour)!.name}</th>
            <td>
              {inOut(b.before.value)}
              <small>{b.before.state}</small>
            </td>
            <td>
              {inOut(b.after)}
              {b.full ? (
                <>
                  {" "}
                  <span class="place__full">{b.fullBefore ? "already full" : "full"}</span>
                </>
              ) : null}
            </td>
            <td>
              {formatPower(b.limit)}
              <small>
                {b.limitSource === "published"
                  ? "planned capacity"
                  : "highest flow in the last 30 days"}
              </small>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Demand(props: { demand: ReturnType<typeof expectedShare> }) {
  const { hoursUsed, totalHours, average } = props.demand;
  if (!average) {
    return (
      <p>
        Share of expected demand: <DataStateBadge state="missing" />{" "}
        {hoursUsed === 0
          ? "No demand forecast is published for this country."
          : `Only ${hoursUsed} of ${totalHours} hours have a forecast.`}
      </p>
    );
  }
  return (
    <p>
      That is <strong>{formatPercent(average.share)}</strong> of the country's average expected
      demand ({formatPower(average.mw)}). {hoursUsed} of {totalHours} hours have a forecast.{" "}
      <DataStateBadge
        state="modelled"
        method="Size divided by the day-ahead demand forecast for the next 24 hours, not measured demand."
      />
    </p>
  );
}

function SizeField(props: { value: number; onChange: (mw: number) => void }) {
  const { value, onChange } = props;
  const [custom, setCustom] = useState(!(SIZE_PRESETS_MW as readonly number[]).includes(value));
  const [text, setText] = useState(String(value));
  const valid = parseSize(text) !== null;
  return (
    <fieldset class="place__sizes">
      <legend>Size</legend>
      {SIZE_PRESETS_MW.map((mw) => (
        <label key={mw}>
          <input
            type="radio"
            name="dc-size"
            checked={!custom && value === mw}
            onChange={() => {
              setCustom(false);
              setText(String(mw));
              onChange(mw);
            }}
          />
          {formatPower(mw)}
        </label>
      ))}
      <label>
        <input type="radio" name="dc-size" checked={custom} onChange={() => setCustom(true)} />
        Custom
      </label>
      {custom ? (
        <div>
          <label>
            Size in MW
            <input
              type="number"
              inputMode="numeric"
              min={MIN_SIZE_MW}
              max={MAX_SIZE_MW}
              step={1}
              value={text}
              aria-invalid={!valid}
              aria-describedby="dc-size-error"
              onInput={(e) => {
                const t = (e.target as HTMLInputElement).value;
                setText(t);
                const mw = parseSize(t);
                if (mw !== null) onChange(mw);
              }}
            />
          </label>
          <p id="dc-size-error" hidden={valid}>
            Enter a whole number from {MIN_SIZE_MW} to {MAX_SIZE_MW}.
          </p>
        </div>
      ) : null}
    </fieldset>
  );
}
