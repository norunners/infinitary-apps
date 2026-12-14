import type { z } from "zod";
import type { DeviceMake } from "./deviceArrival";
import type { Said, SaidPart } from "./i18n/said";
import type { CoreInvokeChannel } from "./ipc";

/**
 * Stable permissions, independent of Settings tabs. Captain can run every
 * line. `asked` and `own-words` are the first mate's at any wake, on its
 * judgment that the captain asked - in any form for `asked`, in his typed
 * words for `own-words` - with that evidence (INF-751). `judgment` is the
 * first mate's own judgment of what the captain wants, whatever began its
 * turn (INF-638), with its reason as evidence.
 */
export type ActionTier = "asked" | "own-words" | "hands" | "yours" | "judgment";
export type ActionLine = {
  alwaysTrail?: boolean;
  /** Settings owned inside a shared request object (or its selector enum). */
  fields?: string[];
  /**
   * Of `fields`, those this value's request sets, when it sets fewer than
   * all: what a window checks and sets of its own value (docs/view.md, "What
   * the first mate asks of a window"). Absent, every one of `fields`.
   */
  sets?: (value: Record<string, unknown>) => string[];
  area:
    | "projects"
    | "appearance"
    | "general"
    | "panels"
    | "intelligence"
    | "automation"
    | "integrations";
  tier: ActionTier;
  /** A core request, or a window's own that only a window answers (`WINDOW_ONLY_CHANNELS`). */
  change: CoreInvokeChannel | "inf:keyboard:reminders:set" | null;
  channels?: CoreInvokeChannel[];
  handover?: "settings" | "subscriptions" | "projects" | "devices";
  /**
   * A multi-machine line (docs/devices.md): with no host to hand it over,
   * the Firstmate is told the line alone, since no button it can put on a
   * card opens what the line needs. Every line whose handover is `devices`
   * is one already.
   */
  multiMachine?: boolean;
  /**
   * A hands line whose card the host writes from the checked request, at
   * any wake (the setup card, docs/fleet.md "Asking the first mate to add a
   * project"): app_change puts it up through its delegate's `propose`, and
   * only the captain's click on it runs the line's change.
   */
  proposes?: true;
  /**
   * The card a hands line offers in place of acting, from the value the
   * Firstmate passed and the line's current value: its words and its one
   * button. Absent, the host offers a plain Open Settings card. It throws a
   * reason when the value names nothing it can offer.
   */
  offer?: (
    value: Record<string, unknown>,
    current: unknown,
    /**
     * The system the home runs, for a line whose words name its settings,
     * and what `offerReads` read, for an offer whose row reads it too.
     */
    here: { platform: string; also?: unknown },
  ) => HandoverOffer;
  /** A second read an offer needs beside `current`, as the Settings row it opens reads it. */
  offerReads?: CoreInvokeChannel;
  current: CoreInvokeChannel | "inf:keyboard:reminders" | null;
  value: z.ZodType;
  line: string;
  /** The line as served on a home of this system, where its words differ by system; `line` elsewhere. */
  lineOn?: (platform: string) => string;
  toRequest: (
    value: Record<string, unknown>,
    current: unknown,
    expandHome: (path: string) => string,
    /** The first mate's evidence, for a line whose request keeps it. */
    evidence?: string,
  ) => unknown[];
  readValue: (current: unknown) => Record<string, unknown>;
  done: (value: Record<string, unknown>) => string;
  /**
   * The whole Activity line as a fact, so it follows its reader's language
   * (docs/i18n.md, "Saved facts"): `done` led by who changed it, and naming
   * the computer whose window it changed. Absent or undefined, the line is
   * `done` in English.
   */
  doneSaid?: (
    value: Record<string, unknown>,
    lead: { who: string | SaidPart; computer?: string },
  ) => Said | undefined;
  /**
   * A setting with a scale: the words of the captain's settled run
   * (docs/orchestrator-contract.md, "Settled runs"), from the value where
   * the run started to the value where it settled, each as `readValue`
   * reads it. Absent, a run says `done` of where it settled.
   */
  settled?: (from: Record<string, unknown>, to: Record<string, unknown>) => string;
  /**
   * The trail of a line whose request does more than this line's act, or
   * whose act leaves no value to compare, or a value too narrow to show it
   * (own ambient styles, read by name): the value its feed line says, from
   * the request, the handler's answer and the line's value read before, or
   * null when this request was not the line's act (a secret action other
   * than ending a read), so it leaves no line of this one's.
   */
  trailOf?: (
    args: readonly unknown[],
    result: unknown,
    before: unknown,
  ) => Record<string, unknown> | null;
  /**
   * A `trailOf` line whose act changes one setting of several (an
   * integration's action, a computer's switch): which one, and its state
   * before and after, from the value `trailOf` said, so the captain's steps
   * on it settle as one run and steps on another never join it
   * (docs/orchestrator-contract.md, "Settled runs"). Absent, each act is a
   * line of its own.
   */
  settlesAs?: (said: Record<string, unknown>) => { target: string; from: unknown; to: unknown };
  /** What the handler's answer tells the first mate beside the value read after, for an act. */
  answers?: (result: unknown) => Record<string, unknown>;
  /**
   * A line that runs only part of its request's acts: why the first mate's
   * request asks another of them, or null when it is this line's act. The
   * dispatcher checks it before every first mate request on the channel.
   */
  refuses?: (args: readonly unknown[]) => string | null;
};
/**
 * The card the host files for the captain when the Firstmate asks for a
 * hands action (app_change): built by the host from typed facts, never by
 * the Firstmate, so its button does exactly what its words say.
 */
export type HandoverOffer = {
  /** Stable, so asking twice revises one card. */
  cardId: string;
  title: string;
  /** Plain text, one sentence or two each. */
  paragraphs: string[];
  /** The default button, which opens Settings on the line's section. */
  label: string;
  danger?: boolean;
  /** The button that closes the card and does nothing. */
  decline: string;
  /**
   * The facts its title, paragraphs and buttons were worded from, when they
   * are the app's catalog words: the card keeps them (`cardWordsMark`,
   * `saidMark`), so each view words it in its own language.
   */
  said?: { title: Said; paragraphs: Said[]; label: Said; decline: Said };
  /** Paragraphs keeping catalog facts beside legacy English (`saidMark`); `paragraphs` in English. */
  parts?: readonly (readonly (string | Said)[])[];
  /**
   * What the section does on arrival (`openEffectSchema`): a phone's link,
   * or the exact place it opens (`section`, and the `item` it shows), and
   * whether the act there is only on the first mate's own computer (`fromHome`).
   */
  arrival?:
    | { make: DeviceMake }
    | { phone: true }
    | { item: string; fromHome?: true }
    | { section: string; item: string; fromHome?: true }
    | { fromHome: true }
    | { forgeSignInOn: { deviceId: string; host: string } }
    | { remove: string }
    | { add: string }
    | { addressForm: true }
    | { addFormCan: "control" | "work" }
    | { update: string }
    | { tailscale: boolean }
    | { ability: { deviceId: string; ability: "control" | "work"; on: boolean } }
    | { privateSite: string }
    | { signIn: string }
    | { signInOn: { deviceId: string; providerId: string } };
};
