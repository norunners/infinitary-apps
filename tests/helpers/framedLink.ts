/**
 * A crewmate on a computer that runs work, reached over a link that frames each order as the
 * connection does, for the tests of how much one delivery from its lane carries and of the rows
 * its link refused (`crewSteer.delivery.test.ts`, `crewSteer.frameRefusal.test.ts`).
 */

import { createHash } from "node:crypto";
import { channelIn, OWN_SPELLING, type Spelling } from "@shared/codeNames";
import { CONNECTION_MAX_FRAME_BYTES, invokeArgs } from "@shared/connection";
import { expect } from "vitest";
import { CLAUDE_CONTROL_PROFILE } from "../../src/core/claude/claudeQueryCore";
import {
  FIRST_REQUEST_ID,
  frameRoom,
  OrderTooLongError,
} from "../../src/core/connection/orderFrame";
import { PlacedSession, type PlacedSessionLink } from "../../src/core/placed/placedSession";
import { SESSION_COMPACTION } from "../../src/core/session/compaction";
import type { SessionCompaction } from "../../src/core/session/session";
import {
  type FakeCrewmate,
  fakeCrewmate,
  intentOf,
  type SetupExtras,
  setup,
  tick,
  workComputer,
} from "./crewHarness";

/** One order a placed session sent, as the connection frames it. */
export type Frame = {
  channel: string;
  bytes: number;
  text: string;
  images: number;
  orderId: string;
};

/**
 * A placed session over a link that frames each order as the connection does (`Connection.ask`),
 * keeping the frame's size, words and picture count, and refuses one longer than a frame as the
 * connection does (`OrderTooLongError`), though it keeps that frame's facts too. Its first
 * `refuseSteers` steers are refused once framed, as a turn that did not take them, and its first
 * `refusePrompts` prompts as the connection refuses an order past its frame; the rest are
 * delivered, and each prompt starts a turn there, answered once `answer` resolves. Each prompt
 * carries the summary rule `compaction` answers, the crew's own unless a test changes it, as the
 * placed sessions' link does (`PlacedSessions`). It numbers its orders from `home`'s count, which
 * the home's one connection keeps for every work computer's link (`startConnection`), so a link
 * made again under the same `home` goes on from where the last one left it, and spells their
 * channels in `spelling`, as a link that negotiated it does; it answers how it would frame the
 * next order as the connection does (`HomeConnection.framing`, read through `linkRoom`).
 */
export function framedPlaced(
  taskId: string,
  frames: Frame[],
  {
    refuseSteers = 0,
    refusePrompts = 0,
    answer = async () => {},
    compaction = () => SESSION_COMPACTION,
    home = homeCount(),
    spelling = OWN_SPELLING,
  }: {
    refuseSteers?: number;
    refusePrompts?: number;
    answer?: () => Promise<void>;
    compaction?: () => SessionCompaction;
    home?: HomeCount;
    spelling?: Spelling;
  } = {},
) {
  let refusing = refuseSteers;
  let refusingPrompts = refusePrompts;
  let turn = 0;
  const link: PlacedSessionLink = {
    task: taskId,
    backend: "claude",
    recordDir: "/tmp/placed-record",
    callbacks: undefined,
    compaction,
    order: async (channel, args) => {
      const id = home.next;
      home.next += 1;
      const text = JSON.stringify({
        t: "invoke",
        id,
        channel: channelIn(channel, spelling),
        args: invokeArgs(args),
      });
      const [order] = args as [{ text: string; images?: unknown[]; orderId: string }];
      const bytes = Buffer.byteLength(text, "utf8");
      frames.push({
        channel,
        bytes,
        text: order.text,
        images: order.images?.length ?? 0,
        orderId: order.orderId,
      });
      if (bytes > CONNECTION_MAX_FRAME_BYTES) throw new OrderTooLongError(bytes);
      if (channel === "inf:session:prompt" && refusingPrompts > 0) {
        refusingPrompts -= 1;
        throw new OrderTooLongError(bytes);
      }
      if (channel === "inf:session:prompt") {
        turn += 1;
        await answer();
        return { turn } as never;
      }
      if (refusing > 0) {
        refusing -= 1;
        throw new Error("The turn did not take the steer.");
      }
      return { delivered: true } as never;
    },
    inReach: () => true,
    takesIdleLetGo: () => false,
    takesFirstSteer: () => false,
    copy: async () => {},
    interrupted: () => "",
    unheard: () => "",
    released: () => {},
  };
  const placed = new PlacedSession(link, CLAUDE_CONTROL_PROFILE, {
    sessionId: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
    backend: "claude",
    controlProfile: CLAUDE_CONTROL_PROFILE,
    streaming: false,
  });
  framings.set(placed, (channel) => ({
    id: home.next,
    spelled: channelIn(channel, spelling),
  }));
  return placed;
}

/** The next request id of one home's connection, which every work computer's link shares. */
export type HomeCount = { next: number };

/** A home connection that has asked `next` orders less one; a new one starts at the first id. */
export function homeCount(next = FIRST_REQUEST_ID): HomeCount {
  return { next };
}

const framings = new WeakMap<PlacedSession, (channel: string) => { id: number; spelled: string }>();
const links = new WeakMap<FakeCrewmate, PlacedSession>();
const ownPrompts = new WeakMap<FakeCrewmate, FakeCrewmate["prompt"]>();

/**
 * The computer's answer to how its link would frame an order now (`CrewMachines.frameRoom`), read
 * from the link `through` last gave `crewmate`, whether or not a conversation is open on it.
 */
export function linkRoom(crewmate: FakeCrewmate) {
  return (_machine: string, channel: string) => {
    const placed = links.get(crewmate);
    const framing = placed && framings.get(placed)?.(channel);
    return framing ? frameRoom(channel, framing) : undefined;
  };
}

/**
 * Sends the fake crewmate's steers and prompts through `placed`, which also sizes each prompt,
 * and makes its link the one `linkRoom(crewmate)` reads, and passes on what its computer says: a prompt the link
 * refuses, or one stopped there before its model, fails the turn as the placed session's would.
 * Called again, it replaces the earlier link, as the computer reconnecting does.
 */
export function through(crewmate: FakeCrewmate, placed: PlacedSession) {
  crewmate.steer.mockReset();
  crewmate.steer.mockImplementation((text, images, order) => placed.steer(text, images, order));
  const prompt = ownPrompts.get(crewmate) ?? crewmate.prompt;
  ownPrompts.set(crewmate, prompt);
  links.set(crewmate, placed);
  Object.assign(crewmate, { answersPrompts: true });
  crewmate.prompt = (text, images, order) =>
    Promise.race([placed.prompt(text, images, order), prompt(text, images, order)]);
  crewmate.promptOverflow = (text, images, order) => placed.promptOverflow(text, images, order);
  placed.subscribe((event) => crewmate.emit(event));
}

/**
 * The session there reads the order `frame` carried, at saved entry `entry`, and the record places
 * that read on lane row `row`'s steer by the entry it named - a mark is declared only after this.
 */
export async function readFrame(
  h: Pick<ReturnType<typeof setup>, "tasks">,
  taskId: string,
  crewmate: FakeCrewmate,
  frame: Frame | undefined,
  row: number,
  entry: string,
) {
  if (!frame) throw new Error("no order to read");
  const notes = () =>
    (h.tasks
      .timeline(taskId)
      .find((event) => event.kind === "steered" && event.data?.inboxId === row)?.data?.prompts as
      | string[]
      | undefined) ?? [];
  expect(notes().some((note) => note.endsWith(`@${entry}`))).toBe(false);
  crewmate.emit({
    type: "input_read",
    textSha256: sha256(frame.text),
    entry,
    order: frame.orderId,
  });
  await tick();
  expect(notes().some((note) => note.endsWith(`@${entry}`))).toBe(true);
}

export const MINI = "mini-device";

/**
 * A crewmate in its first turn, on a supervisor whose computer that runs work answers `fields`. The
 * computer tells the app each time a conversation folds, as a current one does, so an order carries
 * no fold line until a fold is heard (`crewFolds.ts`) and a frame's bytes are the lines' own.
 */
export async function running(
  fields: Parameters<typeof workComputer>[2] = {},
  crewmate = fakeCrewmate(),
  extras: SetupExtras = {},
) {
  const h = setup(crewmate, {
    ...extras,
    machines: workComputer(MINI, "Studio Mac mini", {
      frameRoom: linkRoom(crewmate),
      reportsFolds: () => true,
      ...fields,
    }),
  });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Count presses",
    intent: intentOf("make the meter count every press"),
  });
  await tick();
  return { ...h, crewmate, taskId };
}

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
