import {
  type DeviceView,
  deviceRunsWork,
  isPhoneSystem,
  reachFrom,
  wordedDeviceLabel,
} from "@shared/devices";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import {
  type CSSProperties,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { focusWithRing } from "../design/focus";
import "./deviceTopology.css";
import { linkWithoutTailscale, onTailnet, type Tailnets, tailnetGap } from "./deviceTailnet";

type Point = readonly [number, number];
const center: Point = [0.5, 0.5];
// Stable seats in reading order; the same point anchors a button and its edge.
const wide: Point[] = [
  [0.17, 0.18],
  [0.5, 0.18],
  [0.83, 0.18],
  [0.15, 0.5],
  [0.85, 0.5],
  [0.17, 0.82],
  [0.5, 0.82],
  [0.83, 0.82],
];
const seats: Record<number, Point[]> = {
  8: wide,
  6: [
    [0.2, 0.18],
    [0.8, 0.18],
    [0.17, 0.5],
    [0.83, 0.5],
    [0.2, 0.82],
    [0.8, 0.82],
  ],
  4: [
    [0.24, 0.18],
    [0.76, 0.18],
    [0.24, 0.82],
    [0.76, 0.82],
  ],
  2: [
    [0.5, 0.18],
    [0.5, 0.82],
  ],
};
const height = 380;

export function deviceContact(device: DeviceView) {
  if (device.controlling) return "live";
  const reach = reachFrom(device);
  if (reach === "in-reach") return "live";
  // A computer being updated is coming back, never away (`computer-updating`).
  return reach === "out-of-reach" && !device.updating ? "away" : "trying";
}

function contactWord(contact: ReturnType<typeof deviceContact>) {
  return contact === "live"
    ? m.settingsDevicesMapLive()
    : contact === "trying"
      ? m.settingsDevicesMapTrying()
      : m.settingsDevicesMapAway();
}

function deviceStatus(device: DeviceView, contact: ReturnType<typeof deviceContact>): string {
  if (contact === "live" && deviceRunsWork(device.kind)) {
    if (device.otherVersion?.takesWork === false) return m.settingsDevicesMapNoNewWork();
    if (device.controlling && !device.inReach) return m.settingsDevicesMapWorkNotReady();
  }
  if (contact === "trying") {
    if (device.restarting) return m.settingsDevicesMapRestarting();
    if (device.updating) return m.settingsDevicesMapUpdating();
    if (reachFrom(device) === "reconnecting" && device.seenAt !== undefined)
      return m.settingsDevicesMapReconnectingSsh();
    return m.settingsDevicesMapConnectingSsh();
  }
  return contactWord(contact);
}

type Tone = "live" | "away" | "warn";
type Line = { tone: Tone; words: readonly { text: string; tone: Tone }[] };

/**
 * One connection line (docs/devices.md, "Who is on Tailscale"): its shape
 * says contact, and its words say it and whether the link can use
 * Tailscale, in the warning color when it cannot.
 */
function lineOf(device: DeviceView, tailnets: Tailnets): Line {
  const contact = deviceContact(device);
  const warn = linkWithoutTailscale(tailnets, device);
  const words: { text: string; tone: Tone }[] = [];
  if (contact !== "live") words.push({ text: contactWord(contact), tone: "away" });
  if (warn) words.push({ text: m.settingsDevicesMapNoTailscale(), tone: "warn" });
  else if (contact === "live")
    words.push({
      text:
        tailnets.of(device).state === "signing-in"
          ? m.settingsDevicesMapSigningIn()
          : contactWord(contact),
      tone: "live",
    });
  return { tone: warn ? "warn" : contact === "live" ? "live" : "away", words };
}

/**
 * Where a line's words sit, in the stage's own units: `x`, `y` is the point on
 * the line a broken line breaks around, `half` half that break's length, and
 * `label` where the words stand when they sit beside the line, not on it.
 */
type Placed = { x: number; y: number; half: number; label?: { x: number; y: number } };

// An active retry exposes the missing work response, not a specific failure cause.
function retryDetail(device: DeviceView): string | null {
  return deviceContact(device) === "trying" &&
    !device.updating &&
    reachFrom(device) === "reconnecting"
    ? m.settingsDevicesMapWaitingForWork()
    : null;
}

type Box = { left: number; right: number; top: number; bottom: number };
const overlaps = (a: Box, b: Box) =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/**
 * Where each line's words sit: halfway along the line's free run between its
 * two tiles, in the stage's own units, on the line, or beside it when the run
 * is too short for them, as between two tiles stacked close. Null when a
 * line's words fit neither way, or would leave the stage or cover a tile or
 * another line's words: the map then falls back to List, as it does when
 * tiles collide.
 */
function placeWords(
  bounds: DOMRect,
  tiles: readonly DOMRect[],
  nodes: readonly Element[],
  labels: readonly HTMLElement[],
  ring: number,
): Record<string, Placed> | null {
  const scale = bounds.height / height;
  const tileOf = (id: string | null) =>
    tiles[nodes.findIndex((node) => node.getAttribute("data-device-select") === id)];
  const homeTile = tileOf("this-mac");
  const placed: Record<string, Placed> = {};
  if (!homeTile) return placed;
  const taken: Box[] = [];
  const cx = homeTile.left + homeTile.width / 2;
  const cy = homeTile.top + homeTile.height / 2;
  for (const label of labels) {
    const id = label.getAttribute("data-topology-line");
    const tile = tileOf(id);
    if (!id || !tile) continue;
    const dx = tile.left + tile.width / 2 - cx;
    const dy = tile.top + tile.height / 2 - cy;
    const length = Math.hypot(dx, dy) || 1;
    const ux = Math.abs(dx) / length || 1e-6;
    const uy = Math.abs(dy) / length || 1e-6;
    // How far the line runs inside each tile before it leaves it.
    const inHome = Math.min(homeTile.width / 2 / ux, homeTile.height / 2 / uy);
    const inTile = Math.min(tile.width / 2 / ux, tile.height / 2 / uy);
    const size = label.getBoundingClientRect();
    const half = (ux * size.width + uy * size.height) / 2;
    const run = length - inHome - inTile;
    if (run < 2 * ring) return null;
    const at = (inHome + length - inTile) / 2;
    const x = cx + (dx / length) * at;
    const y = cy + (dy / length) * at;
    const boxAt = (bx: number, by: number) => ({
      left: bx - size.width / 2,
      right: bx + size.width / 2,
      top: by - size.height / 2,
      bottom: by + size.height / 2,
    });
    const free = (box: Box) =>
      box.left >= bounds.left &&
      box.right <= bounds.right &&
      box.top >= bounds.top &&
      box.bottom <= bounds.bottom &&
      !tiles.some((other) => overlaps(other, box)) &&
      !taken.some((other) => overlaps(other, box));
    // Beside the line: off it by half the words' reach across it and the ring's room.
    const across = (uy * size.width + ux * size.height) / 2 + ring;
    const nx = -dy / length;
    const ny = dx / length;
    const spots =
      run >= 2 * half + 2 * ring
        ? [{ bx: x, by: y, on: true }]
        : [
            { bx: x + nx * across, by: y + ny * across, on: false },
            { bx: x - nx * across, by: y - ny * across, on: false },
          ];
    const spot = spots.find(({ bx, by }) => free(boxAt(bx, by)));
    if (!spot) return null;
    taken.push(boxAt(spot.bx, spot.by));
    placed[id] = {
      x: (x - bounds.left) / scale,
      y: (y - bounds.top) / scale,
      half: (spot.on ? half + ring : Math.min(10 * scale, run / 4)) / scale,
      ...(spot.on
        ? {}
        : { label: { x: (spot.bx - bounds.left) / scale, y: (spot.by - bounds.top) / scale } }),
    };
  }
  return placed;
}

export function DeviceTopology({
  home,
  peers,
  selected,
  progressFor,
  onSelect,
  tailnets,
}: {
  home: string;
  peers: readonly DeviceView[];
  selected: string | null;
  progressFor: (device: DeviceView) => string | null;
  onSelect: (id: string | null) => void;
  tailnets: Tailnets;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const mapButton = useRef<HTMLButtonElement>(null);
  const listButton = useRef<HTMLButtonElement>(null);
  const pager = useRef<HTMLDivElement>(null);
  const moveControlFocus = useCallback((includeMap: boolean) => {
    const list = listButton.current;
    const active = list?.ownerDocument.activeElement;
    if (
      list &&
      active &&
      (pager.current?.contains(active) || (includeMap && active === mapButton.current))
    )
      focusWithRing(list, { preventScroll: true });
  }, []);
  const bindPager = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node) moveControlFocus(false);
      pager.current = node;
    },
    [moveControlFocus],
  );
  const [blockedMap, setBlockedMap] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [layout, setLayout] = useState<"map" | "list">("map");
  const [pageStart, setPageStart] = useState(0);
  const [turn, setTurn] = useState(false);
  const [placed, setPlaced] = useState<Record<string, Placed>>({});
  useEffect(() => {
    const node = root.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const next = entry?.contentRect.width ?? 0;
      if (next > 0 && next < 190) moveControlFocus(true);
      setWidth(next);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [moveControlFocus]);
  const size = width >= 710 ? 8 : width >= 530 ? 6 : width >= 370 ? 4 : 2;
  const last = Math.max(0, Math.ceil(peers.length / size) - 1);
  const page = Math.min(last, Math.floor(pageStart / size));
  const active = peers.findIndex((peer) => peer.id === selected);
  // Follow a selection made in List or from a card. Browsing a different page
  // does not change the inspector or implicitly select a different computer.
  useEffect(() => {
    if (active >= 0) setPageStart(active);
  }, [active]);
  const pagePeers = peers.slice(page * size, (page + 1) * size);
  const homeGap = tailnetGap(tailnets.home);
  const mapKey = JSON.stringify([
    width,
    home,
    homeGap,
    pagePeers.map((device) => [
      device.id,
      deviceStatus(device, deviceContact(device)),
      retryDetail(device),
      progressFor(device),
      lineOf(device, tailnets).words,
    ]),
  ]);
  const mapFits = (width === 0 || width >= 190) && blockedMap !== mapKey;
  const map = layout === "map" && mapFits;
  const shown = map ? pagePeers : peers;
  useLayoutEffect(() => {
    if (width < 190 || blockedMap !== mapKey) return;
    const list = listButton.current;
    if (!list) return;
    const fonts = list.ownerDocument.fonts;
    const remeasure = () => {
      const focused = list.ownerDocument.activeElement;
      const deviceId = focused?.getAttribute("data-device-select");
      // An off-page List row unmounts on a map retry, but not in explicit List.
      if (
        layout === "map" &&
        focused &&
        deviceId &&
        deviceId !== "this-mac" &&
        stage.current?.contains(focused) &&
        !pagePeers.some((peer) => peer.id === deviceId)
      )
        focusWithRing(list, { preventScroll: true });
      setBlockedMap("");
    };
    fonts.addEventListener("loadingdone", remeasure);
    fonts.addEventListener("loadingerror", remeasure);
    return () => {
      fonts.removeEventListener("loadingdone", remeasure);
      fonts.removeEventListener("loadingerror", remeasure);
    };
  }, [blockedMap, layout, mapKey, pagePeers, width]);
  useLayoutEffect(() => {
    // A rejection applies only to the current map. If it returns later,
    // measure again so fallback can hand off focus before disabling Map.
    if (blockedMap && blockedMap !== mapKey) setBlockedMap("");
    const plot = stage.current;
    if (!map || !plot || width === 0 || typeof ResizeObserver === "undefined") return;
    const nodes = Array.from(plot.querySelectorAll("[data-device-select]"));
    const labels = Array.from(plot.querySelectorAll<HTMLElement>("[data-topology-line]"));
    const check = () => {
      const bounds = plot.getBoundingClientRect();
      // Include the focus outline (2 px) and offset (2 px), scaled with the stage.
      const ring = (4 * bounds.height) / height;
      const tiles = nodes.map((node) => node.getBoundingClientRect());
      const words = placeWords(bounds, tiles, nodes, labels, ring);
      if (
        !words ||
        tiles.some(
          (tile, i) =>
            tile.left - ring < bounds.left ||
            tile.right + ring > bounds.right ||
            tile.top - ring < bounds.top ||
            tile.bottom + ring > bounds.bottom ||
            tiles
              .slice(0, i)
              .some(
                (other) =>
                  other.left - 2 * ring < tile.right &&
                  other.right + 2 * ring > tile.left &&
                  other.top - 2 * ring < tile.bottom &&
                  other.bottom + 2 * ring > tile.top,
              ),
        )
      ) {
        moveControlFocus(true);
        setBlockedMap(mapKey);
        return;
      }
      setPlaced((was) => (JSON.stringify(was) === JSON.stringify(words) ? was : words));
    };
    check();
    const observer = new ResizeObserver(check);
    for (const node of [...nodes, ...labels]) observer.observe(node);
    return () => observer.disconnect();
  }, [blockedMap, map, mapKey, moveControlFocus, width]);
  const positions = seats[size] ?? wide;
  const shiftFocus = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (!step) return;
    const buttons = Array.from(
      event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("button") ?? [],
    );
    const index = buttons.indexOf(event.currentTarget);
    if (index < 0) return;
    event.preventDefault();
    const next = buttons[(index + step + buttons.length) % buttons.length];
    if (next) focusWithRing(next);
  };
  const select = (id: string | null) => {
    if (id === null) setTurn(true);
    onSelect(id);
  };
  const node = (device: DeviceView | null, point: Point) => {
    const contact = device ? deviceContact(device) : null;
    const label = device ? wordedDeviceLabel(device) : home;
    const status = device && contact ? deviceStatus(device, contact) : m.settingsDevicesMapHome();
    const line = device ? lineOf(device, tailnets) : null;
    // On the map the line carries contact, so a tile keeps only a longer status;
    // a List row has no line, so it says the line's words after its name.
    const state =
      map && contact && status === contactWord(contact)
        ? null
        : map || !line
          ? status
          : [
              status,
              ...line.words
                .filter(
                  (word) =>
                    word.tone === "warn" ||
                    (word.tone === "live" && word.text !== contactWord("live")),
                )
                .map((word) => word.text),
            ].join(" · ");
    const progress = device ? progressFor(device) : null;
    const waitingForWork = device ? retryDetail(device) : null;
    return (
      <button
        key={device?.id ?? ""}
        type="button"
        className="fm-topology-node"
        style={
          { "--node-x": `${point[0] * 100}%`, "--node-y": `${point[1] * 100}%` } as CSSProperties
        }
        data-device-select={device?.id ?? "this-mac"}
        data-line-tone={line?.tone}
        data-tailscale-gap={(device ? line?.tone === "warn" : homeGap) || undefined}
        aria-pressed={selected === (device?.id ?? null)}
        title={label}
        onKeyDown={shiftFocus}
        onClick={() => select(device?.id ?? null)}
      >
        {device ? (
          <DeviceGlyph phone={isPhoneSystem(device.system)} />
        ) : (
          <HomeGlyph turning={turn} onEnd={() => setTurn(false)} />
        )}
        <span className="fm-topology-name" dir="auto">
          {label}
        </span>
        {(state || waitingForWork || (progress && progress !== state)) && (
          <span className="fm-topology-state" data-contact={contact}>
            {state}
            {waitingForWork && <span className="fm-topology-progress">{waitingForWork}</span>}
            {progress && progress !== state && (
              <span className="fm-topology-progress">{progress}</span>
            )}
          </span>
        )}
        {!device && homeGap && (
          <span className="fm-topology-mark" data-tone="warn">
            {m.settingsDevicesMapNoTailscale()}
          </span>
        )}
        {map && line && (
          <span className="fm-topology-hidden">
            {line.words.map((word) => word.text).join(", ")}
          </span>
        )}
      </button>
    );
  };
  return (
    <div ref={root} className="fm-topology" data-device-topology="">
      <div className="fm-topology-bar">
        <span className="fm-topology-count">
          {m.settingsDevicesMapCount({
            count: formatNumber(peers.filter((device) => deviceContact(device) === "live").length),
            total: formatNumber(peers.length),
          })}
          <span aria-hidden="true"> · </span>
          <span
            data-topology-tailscale=""
            data-tone={
              homeGap || peers.some((device) => tailnetGap(tailnets.of(device)))
                ? "warn"
                : undefined
            }
          >
            {m.settingsDevicesMapTailscaleCount({
              count: formatNumber(
                [tailnets.home, ...peers.map((device) => tailnets.of(device))].filter(onTailnet)
                  .length,
              ),
              total: formatNumber(peers.length + 1),
            })}
          </span>
        </span>
        <fieldset className="fm-topology-switch" aria-label={m.settingsDevicesMapLayout()}>
          <button
            ref={mapButton}
            type="button"
            aria-pressed={map}
            disabled={!mapFits}
            onClick={() => setLayout("map")}
          >
            {m.settingsDevicesMapMode()}
          </button>
          <button
            ref={listButton}
            type="button"
            aria-pressed={!map}
            onClick={() => setLayout("list")}
          >
            {m.settingsDevicesListMode()}
          </button>
        </fieldset>
      </div>
      <div ref={stage} className="fm-topology-stage" data-layout={map ? "map" : "list"}>
        {map && width > 0 && (
          <svg className="fm-topology-edges" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
            <ellipse cx={width / 2} cy={height / 2} rx={width * 0.38} ry={129} />
            <ellipse cx={width / 2} cy={height / 2} rx={width * 0.29} ry={95} />
            {shown.map((peer, i) => (
              <Edge
                key={peer.id}
                width={width}
                point={positions[i] ?? center}
                contact={deviceContact(peer)}
                tone={lineOf(peer, tailnets).tone}
                placed={placed[peer.id]}
              />
            ))}
          </svg>
        )}
        {node(null, center)}
        {shown.map((peer, i) => node(peer, positions[i] ?? center))}
        {map &&
          width > 0 &&
          shown.map((peer, i) => {
            const line = lineOf(peer, tailnets);
            const at = placed[peer.id];
            const point = positions[i] ?? center;
            return (
              <span
                key={peer.id}
                className="fm-topology-line"
                data-topology-line={peer.id}
                data-tone={line.tone}
                aria-hidden="true"
                style={{
                  left: at ? (at.label ?? at).x : ((point[0] + center[0]) / 2) * width,
                  top: at ? (at.label ?? at).y : ((point[1] + center[1]) / 2) * height,
                }}
              >
                {line.words.map((word) => (
                  <span key={word.text} data-tone={word.tone}>
                    {word.text}
                  </span>
                ))}
              </span>
            );
          })}
      </div>
      {map && (
        <div className="fm-topology-foot">
          <div className="fm-topology-legend">
            {(["live", "trying", "away"] as const).map((contact) => (
              <span key={contact}>
                <svg viewBox="0 0 22 8" aria-hidden="true">
                  <LinkStroke
                    end={[22, 4]}
                    start={[0, 4]}
                    contact={contact}
                    tone={contact === "live" ? "live" : "away"}
                  />
                </svg>
                {contactWord(contact)}
              </span>
            ))}
            <span>
              <svg viewBox="0 0 22 8" aria-hidden="true">
                <LinkStroke end={[22, 4]} start={[0, 4]} contact="live" tone="warn" />
              </svg>
              {m.settingsDevicesMapNoTailscale()}
            </span>
          </div>
          {last > 0 && (
            <div ref={bindPager} className="fm-topology-pager">
              <button
                type="button"
                aria-disabled={page === 0}
                onClick={() => {
                  if (page > 0) setPageStart((page - 1) * size);
                }}
              >
                {m.settingsDevicesMapPrevious()}
              </button>
              <span aria-live="polite">
                {m.settingsDevicesMapPage({
                  page: formatNumber(page + 1),
                  total: formatNumber(last + 1),
                })}
              </span>
              <button
                type="button"
                aria-disabled={page >= last}
                onClick={() => {
                  if (page < last) setPageStart((page + 1) * size);
                }}
              >
                {m.settingsDevicesMapNext()}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function DeviceGlyph({ phone }: { phone: boolean }) {
  return (
    <svg
      className="fm-topology-glyph"
      data-device-glyph={phone ? "handset" : "computer"}
      viewBox="0 0 32 24"
      aria-hidden="true"
    >
      {phone ? (
        <>
          <rect x="9" y="1" width="14" height="22" rx="3" />
          <path d="M14 4h4m-4 16h4" strokeLinecap="round" />
        </>
      ) : (
        <>
          <rect x="4" y="2" width="24" height="16" rx="2" />
          <path d="M16 18v4m-6 0h12M7 14h18" />
        </>
      )}
    </svg>
  );
}

// An oblique projection of the two cubes and eight joins of a tesseract.
const corners: Point[] = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];
const vertices = [13, 7].flatMap((radius) =>
  [0, 1].flatMap((rear) =>
    corners.map(
      ([x, y]) =>
        [
          32 + x * radius + (rear ? 7 : -7),
          29 + y * radius + (rear ? -6 : 6) + x * radius * 0.16,
        ] as Point,
    ),
  ),
);
const wires = vertices.flatMap((_, i) =>
  [(i & ~3) + ((i + 1) % 4), ...(i % 8 < 4 ? [i + 4] : []), ...(i < 8 ? [i + 8] : [])].map(
    (j) => [i, j] as const,
  ),
);

function line(start: Point, end: Point) {
  return `M${start[0]},${start[1]}L${end[0]},${end[1]}`;
}
function HomeGlyph({ turning, onEnd }: { turning: boolean; onEnd: () => void }) {
  return (
    <svg
      className="fm-topology-home"
      data-turn={turning}
      onAnimationEnd={onEnd}
      viewBox="0 0 64 58"
      aria-hidden="true"
    >
      {wires.map(([i, j]) => (
        <path
          key={`${i}-${j}`}
          opacity={i % 8 >= 4 ? 0.45 : 0.82}
          d={line(vertices[i] ?? center, vertices[j] ?? center)}
        />
      ))}
      {vertices.map(([x, y], i) => (
        <circle
          key={`${x}-${y}`}
          cx={x}
          cy={y}
          r={i < 4 ? 1.45 : 1.1}
          opacity={i % 8 >= 4 ? 0.55 : 1}
        />
      ))}
    </svg>
  );
}

function Edge({
  width,
  point,
  contact,
  tone,
  placed,
}: {
  width: number;
  point: Point;
  contact: ReturnType<typeof deviceContact>;
  tone: Tone;
  placed: Placed | undefined;
}) {
  const start: Point = [width / 2, height / 2];
  const end: Point = [width * point[0], height * point[1]];
  return <LinkStroke start={start} end={end} contact={contact} tone={tone} placed={placed} />;
}

/** A link's stroke: solid, dots, or broken with a cap at each side of its words. */
function LinkStroke({
  start,
  end,
  contact,
  tone,
  placed,
}: {
  start: Point;
  end: Point;
  contact: ReturnType<typeof deviceContact>;
  tone: Tone;
  placed?: Placed | undefined;
}) {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const length = Math.hypot(dx, dy) || 1;
  const gap = placed?.half ?? Math.min(10, length * 0.2);
  const middle: Point = placed
    ? [placed.x, placed.y]
    : [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
  const near: Point = [middle[0] - (gap * dx) / length, middle[1] - (gap * dy) / length];
  const far: Point = [middle[0] + (gap * dx) / length, middle[1] + (gap * dy) / length];
  const cap = ([x, y]: Point) =>
    line(
      [x - (2.6 * dy) / length, y + (2.6 * dx) / length],
      [x + (2.6 * dy) / length, y - (2.6 * dx) / length],
    );
  return (
    <path
      className="fm-topology-edge"
      data-contact={contact}
      data-tone={tone}
      d={
        contact === "away"
          ? line(start, near) + cap(near) + cap(far) + line(far, end)
          : line(start, end)
      }
    />
  );
}
