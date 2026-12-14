import { CONTRACT_CHANGES } from "../../src/core/connection/contractChanges";
import { PlacedTasks } from "../../src/core/helper/placedTasks";
import type { WorkingCopies } from "../../src/core/helper/workingCopies";
import {
  type CopyingConversation,
  workingCopyOrder,
} from "../../src/core/helper/workingCopyOrders";
import { appPathsFor } from "../../src/core/paths";
import { PlacedCopies } from "../../src/core/placed/placedCopies";
import type { TaskRecord } from "../../src/core/storage/taskRecords";
import type { WorkOrderChannel } from "../../src/shared/work";
import { scratchDir } from "./scratchDirs";

/** The computer that runs work, by the id the home's records name it with. */
export const THERE = "device-there";

/**
 * The home's real copies side for a computer that runs work
 * (`PlacedCopies.copiesOn`) over that computer's real working copies: each
 * order goes straight to the computer's own order handler
 * (`workingCopyOrder`), where the product sends it over the connection, so
 * both ends' code runs and only the connection is left out. `records`
 * stands in for the home's task records, read as `TaskService.get` reads
 * them; `changes` is what the computer's hello lists.
 */
export function copiesThere(options: {
  dataDir: string;
  copies: WorkingCopies;
  records?: (taskId: string) => Partial<TaskRecord> | undefined;
  changes?: readonly string[];
  inReach?: () => boolean;
}): PlacedCopies {
  const tasks = new PlacedTasks(options.dataDir, options.copies.worktreesDir);
  const held = new Map<string, CopyingConversation>();
  const conversation = (task: string): CopyingConversation => {
    let found = held.get(task);
    if (!found) {
      found = {
        task,
        state: { turn: 0, seq: 0, kept: 0, closed: true },
        session: null,
        opening: null,
        orders: new Map(),
        copying: new Map(),
      };
      held.set(task, found);
    }
    return found;
  };
  const inReach = options.inReach ?? (() => true);
  return new PlacedCopies({
    tasks: {
      get: (taskId: string) => options.records?.(taskId),
      timeline: () => [],
    },
    devices: {
      inReach,
      version: () => ({ changes: options.changes ?? [...CONTRACT_CHANGES.names] }),
      ask: async (_deviceId: string, channel: WorkOrderChannel, args: unknown) => {
        if (!inReach()) throw new Error("That computer is out of reach, so nothing was sent.");
        return workingCopyOrder(
          {
            copies: options.copies,
            tasks,
            hold: conversation,
            remember: (conversation, orderId, answer) => conversation.orders.set(orderId, answer),
            busy: () => false,
            releaseConversation: async () => {},
          },
          channel,
          args,
        );
      },
      takesCurrentWork: () => true,
    },
    paths: appPathsFor(scratchDir("infinitary-copies-there-home-")),
    homeRepo: async () => undefined,
    projects: () => [],
    deviceName: () => "Mac mini",
    projectName: () => undefined,
    broadcastEvent: () => {},
    now: () => Date.now(),
    log: () => {},
    closeThere: async () => {},
    copyRecordThere: async () => {},
    heldThere: async () => options.copies.list(),
  } as never);
}
