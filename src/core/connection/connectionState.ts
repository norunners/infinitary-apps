import type { Server as NetServer } from "node:net";
import type { Spelling } from "@shared/codeNames";
import type { ContractAccess } from "@shared/contractFeatures";
import type { DeviceRole, DeviceSystem } from "@shared/devices";
import type { RemoteRoute } from "@shared/remoteAccess";
import type { TaskBrowserFrame } from "@shared/taskBrowser";
import type { WebSocket } from "ws";
import type { BrowserViewer } from "../browser/browserViews";
import type { CardReads } from "./cardCompatibility";
import type { CatchUpWatch } from "./catchUpLog";
import type { PairedDevice } from "./connectionTypes";
import type { OpenLocalDoor } from "./localDoor";
import type { Outbox } from "./outbox";
import type { ActionReads } from "./taskAllow";
import type { Unnumbered } from "./viewHello";

export type Client = {
  readonly ws: WebSocket;
  readonly device: PairedDevice;
  /** Admitted by the local door's key, not by pairing: it outlives no pairing and is never one. */
  readonly local: boolean;
  welcomed: boolean;
  /** What this connection does, from its hello: null until it is welcomed. */
  role: DeviceRole | null;
  /** The system its hello said, read only where no kept pairing record names one. */
  helloSystem?: DeviceSystem | undefined;
  /** The contract version its hello spoke, and what the version rule lets it ask. */
  speaks: string;
  /** The spelling of channel names it is written in: its own, when its hello said it reads that one. */
  spelling: Spelling;
  /** The version of Firstmate its hello said it runs, when it said one. */
  appVersion: string | undefined;
  /** The contract changes its hello listed, when it listed any. */
  changes: readonly string[] | undefined;
  /** The look's later choices it does not read (`unreadLook`): every one, until its hello. */
  unreadLook: readonly string[];
  /** Older desktop card decoders are strict; only capable desktops receive the added fields. */
  cardReads: CardReads;
  /** Whether it reads a thread line's contributor fields (`SHARED_CARDS_SINCE`). */
  sharedCards: boolean;
  /** Which card buttons it reads: Allow for the rest of this task, Keep going on credits. */
  actionReads: ActionReads;
  /**
   * How it is sent streamed reply pieces and tool starts and ends
   * (`STREAMED_EVENTS_LIVE`): as `live` frames, under the newest number
   * for a view from before the change, or not at all, as a phone.
   */
  streamed: Unnumbered;
  /** How it is sent the computers' readings (`COMPUTER_READINGS_LIVE`), as `streamed` is. */
  readings: Unnumbered;
  /** How it is sent a card's draft (`CARD_DRAFTS_CHANGE`): live once its hello lists the change, else not at all. */
  drafts: Unnumbered;
  access: ContractAccess;
  closing: boolean;
  /** What the home writes to it, paced by its answers. */
  readonly out: Outbox;
  /** It answered a ping since the last heartbeat: a piece's or the heartbeat's own. */
  answeredPing: boolean;
  waitedForHello: boolean;
  /** For a computer that runs work: its welcome said it takes work, so the home may ask it. */
  takesWork: boolean;
  /** For a computer's work that lists `device-abilities`: the switches it was last told, as JSON. */
  toldAbilities?: string;
  /**
   * A computer's join, dialing once only to hear the home's name: welcomed,
   * and nothing of it is that computer in reach, its version, or work.
   */
  nameOnly: boolean;
  /** A phone (its hello says `ios` or `android`): its welcome and `inf:home:routes` name each copy (`standby-phone`). */
  phone: boolean;
  /** Where its socket came from, read only for the route its catch-up names (`routeOf`). */
  readonly remote: string | undefined;
  /** How its socket reached this computer, for the organization's policy (`allowListAdmits`). */
  readonly reached: RemoteRoute;
  /** A phone's catch-up while it goes (`CatchUpWatch`). */
  catchUp?: CatchUpWatch;
  /**
   * As a view, the one that watches a task's browser through it, made at its
   * first request: its pictures go out as `live` frames to it alone.
   */
  viewer?: BrowserViewer;
  /** Who hears it go: each watch it holds, ended when it closes. */
  gone: (() => void)[];
  /**
   * Per task it watches, whether a picture is still being written to it, and
   * the newest one that came meanwhile: only the newest goes next.
   */
  readonly pictures: Map<string, { next?: TaskBrowserFrame }>;
  /** What the home asked it and waits for, by request id. */
  readonly asked: Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >;
};

export type Run = {
  /** The listeners devices dial, while anything is paired. */
  servers: NetServer[];
  /** The addresses it was asked to listen on, as asked; empty while nothing is paired. */
  chosen: string;
  addresses: string[];
  /** The local door's own listener and its key, for as long as the run lasts. */
  readonly local: { readonly server: NetServer; readonly door: OpenLocalDoor } | null;
  /** Listens on these addresses for devices, in place of those it listened on. */
  readonly listen: (listed: { key: string; addresses: string[] }) => Promise<void>;
  readonly clients: Set<Client>;
  readonly detach: () => void;
  readonly heartbeat: NodeJS.Timeout;
};
