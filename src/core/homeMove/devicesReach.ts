import {
  type DeviceView,
  deviceControls,
  deviceLabel,
  deviceRunsWork,
  isPhone,
  PAIRING_LINK_ALSO_MAX,
  wordedDeviceLabel,
} from "@shared/devices";
import {
  type HomeDialAnswer,
  type HomeDialAsk,
  type HomeDialWhy,
  type HomeMoveGap,
  type HomeReachAnswer,
  homeDialAnswerSchema,
} from "@shared/homeMove";
import { HOME_MOVE_WORDS } from "./words";

/**
 * Your other devices' check of the computer the first mate moves to
 * (docs/devices.md, "The Ready list"; contract change
 * `home-move-reach-devices`): while that computer listens for the reach
 * check, each connected computer that runs work and each connected window
 * dials the addresses where it listens, an address given on the Ready list
 * first, pinned to its key, and says which answered. A connected phone
 * answers the same ask once its hello lists `home-move-reach-phone`; a device
 * that cannot be asked is not checked.
 */

/**
 * How long the old home waits for a device's answer: its dials' 5 seconds, a
 * Tailscale address's two ways side by side within them (`answerDial`), and
 * the way there and back.
 */
export const DEVICE_REACH_WAIT_MS = 10_000;

/**
 * What one device found: an address that answered with that computer's key,
 * none, or not asked; `name` in the language the core speaks, for the Ready list's lines.
 */
export type DialFound = { id: string; name: string } & (
  | { kind: "reached" }
  | { kind: "none"; tried: { address: string; why: HomeDialWhy }[] }
  | { kind: "unchecked" }
);

export type DevicesReachHost = {
  /** Every device on this computer's list, as Settings -> Devices names it. */
  devices: () => readonly Pick<
    DeviceView,
    "id" | "kind" | "name" | "ownName" | "user" | "onThisMac" | "system"
  >[];
  /** A computer that runs work, connected now and listing the change, which `ask` reaches by `inf:home:dial`. */
  work: {
    speaks: (deviceId: string) => boolean;
    ask: (deviceId: string, ask: HomeDialAsk) => Promise<unknown>;
  };
  /** A window, connected now and listing the change, which `ask` reaches by `inf:devices:reach`. */
  window: {
    speaks: (deviceId: string) => boolean;
    ask: (deviceId: string, name: string, ask: HomeDialAsk) => Promise<unknown>;
  };
  /** A phone, connected now and listing `home-move-reach-phone`, which `ask` reaches by `inf:devices:reach`. */
  phone: {
    speaks: (deviceId: string) => boolean;
    ask: (deviceId: string, name: string, ask: HomeDialAsk) => Promise<unknown>;
  };
};

/** `answer` when it names every asked address and arrives within `ms`; null otherwise. */
async function answered(
  asked: Promise<unknown>,
  addresses: readonly string[],
  ms: number,
): Promise<HomeDialAnswer | null> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    const answer = await Promise.race([asked.catch(() => null), late]);
    const parsed = homeDialAnswerSchema.safeParse(answer);
    if (!parsed.success) return null;
    const named = new Set(parsed.data.addresses.map(({ address }) => address));
    return addresses.every((address) => named.has(address)) ? parsed.data : null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Asks every device on the list but `to` at once. A Mac whose window and
 * work are both connected is asked both ways, and reached an address only
 * where each answer that arrived reached it, since each of them follows the
 * first mate after the move.
 */
export async function devicesReach(
  host: DevicesReachHost,
  to: string,
  ask: HomeDialAsk,
  waitMs = DEVICE_REACH_WAIT_MS,
): Promise<DialFound[]> {
  return Promise.all(
    host
      .devices()
      .filter((device) => device.id !== to)
      .map(async (device): Promise<DialFound> => {
        const id = device.id;
        const name = wordedDeviceLabel(device);
        const asks: Promise<unknown>[] = [];
        if (isPhone(device)) {
          if (host.phone.speaks(id)) asks.push(host.phone.ask(id, name, ask));
        } else {
          if (deviceRunsWork(device.kind) && host.work.speaks(id))
            asks.push(host.work.ask(id, ask));
          if (deviceControls(device.kind) && host.window.speaks(id))
            asks.push(host.window.ask(id, deviceLabel(device), ask));
        }
        const answers = (
          await Promise.all(asks.map((each) => answered(each, ask.addresses, waitMs)))
        ).filter((answer): answer is HomeDialAnswer => answer !== null);
        if (!answers.length) return { id, name, kind: "unchecked" };
        const tried: { address: string; why: HomeDialWhy }[] = [];
        let reached = false;
        for (const address of ask.addresses) {
          const why = answers
            .map((answer) => answer.addresses.find((each) => each.address === address)?.why)
            .find((each) => each !== undefined);
          if (why) tried.push({ address, why });
          else reached = true;
        }
        return reached ? { id, name, kind: "reached" } : { id, name, kind: "none", tried };
      }),
  );
}

/**
 * Where your devices dial: an address given on the Ready list first, as the
 * old home dials it, then each address where that computer listens, within
 * the nine an ask carries.
 */
export function devicesDialAt(answer: HomeReachAnswer, given?: string): string[] {
  return [
    ...(given ? [given] : []),
    ...answer.addresses
      .filter((each) => !each.failure && each.address !== given)
      .map((each) => each.address),
  ].slice(0, PAIRING_LINK_ALSO_MAX + 1);
}

/**
 * The Ready list's lines on your other devices (docs/devices.md, "The Ready
 * list"): one note naming those that reached `name`, a note in `--warn` for
 * each that reached none of its addresses with each address and why, and one
 * naming those not checked. None blocks.
 */
export function devicesLines(name: string, devices: readonly DialFound[]): HomeMoveGap[] {
  const words = HOME_MOVE_WORDS;
  const named = (kind: DialFound["kind"]) =>
    devices.filter((device) => device.kind === kind).map((device) => device.name);
  const reached = named("reached");
  const unchecked = named("unchecked");
  return [
    ...(reached.length
      ? [
          {
            id: "devices-reached",
            level: "notes" as const,
            text: words.devicesReached(name, reached),
          },
        ]
      : []),
    ...devices.flatMap((device) =>
      device.kind === "none"
        ? [
            {
              id: `device-reach-${device.id}`.slice(0, 64),
              level: "notes" as const,
              tone: "warn" as const,
              ...words.deviceReachNone(device.name, name, device.tried),
            },
          ]
        : [],
    ),
    ...(unchecked.length
      ? [
          {
            id: "devices-unchecked",
            level: "notes" as const,
            text: words.devicesUnchecked(name, unchecked),
          },
        ]
      : []),
  ];
}
