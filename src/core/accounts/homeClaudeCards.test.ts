import type { AccountView } from "@shared/accounts";
import type { ComputerSignIns } from "@shared/signIns";
import { afterEach, describe, expect, it } from "vitest";
import { computerSelectors, computersSaying } from "../../../tests/helpers/accountSelectors";
import { freshDatabase } from "../../../tests/helpers/database";
import { DeviceSignIns } from "../devices/deviceSignIns";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { startHomeClaudeCards } from "./homeClaudeCards";

/**
 * From the main-thread stalls the freeze recorder caught while a Claude
 * account on a computer that runs work had run out: the Claude account
 * cards' sync asked that computer's selector about every task on the spent
 * account, and each account lookup narrowed the computer's last report
 * again, reading the kept models from settings each time. One sync, from the
 * tick or from a change to the task record, narrows each computer's report
 * once, however much work waits there.
 */

const NOW = Date.parse("2026-12-03T12:00:00Z");
const MINI = {
  id: "6f1c2a1e-5b7d-4c55-9a43-1f0e2d3c4b5a",
  name: "Mac mini",
  kind: "work" as const,
};
const SPENT = { class: "no_headroom" as const, since: NOW - 60_000, resetsAt: NOW + 3_600_000 };
const CLAUDE_MODEL = { provider: "anthropic-claude", id: "claude-opus-5-5" };
const SEAT_MODEL = { provider: "anthropic-claude", id: "claude-sonnet-5-5" };
const CODEX_MODELS = ["gpt-6.1-sol", "gpt-6.0-sol"].map((id) => ({ provider: "openai-codex", id }));

function account(id: string, providerId: string, extra: Partial<AccountView> = {}): AccountView {
  return {
    id,
    providerId,
    kind: "subscription_oauth",
    label: `${id}@example.com`,
    enabled: true,
    connected: true,
    pinned: false,
    createdAt: 1,
    ...(providerId === CLAUDE_MODEL.provider ? { claudeLogin: "own-folder" as const } : {}),
    ...extra,
  };
}

/**
 * What the Mac mini says: both Claude accounts serving the work's model
 * spent, a third with room whose list names only another Claude model, and
 * a Codex account whose own list this Mac narrows. The work moves by itself
 * only to an account serving its model (docs/claude-client.md, "Moving work
 * between Claude accounts"), so it waits, and the switch card offers the
 * account with room.
 */
function miniSays(): ComputerSignIns {
  const claude = [
    account("max", CLAUDE_MODEL.provider, { cutOff: SPENT }),
    account("pro", CLAUDE_MODEL.provider, { cutOff: SPENT }),
    account("seat", CLAUDE_MODEL.provider),
  ];
  return {
    providers: [],
    accounts: [...claude, account("codex", "openai-codex")],
    served: [
      { accountId: "max", models: [CLAUDE_MODEL] },
      { accountId: "pro", models: [CLAUDE_MODEL] },
      { accountId: "seat", models: [SEAT_MODEL] },
      { accountId: "codex", models: CODEX_MODELS, accountList: ["gpt-6.1-sol"] },
    ],
    quota: {
      generatedAt: new Date(NOW).toISOString(),
      fetchedAt: NOW,
      providers: (["max", "pro", "seat"] as const).map((accountId) => ({
        provider: "claude" as const,
        label: "Claude",
        accountId,
        status: "ok" as const,
        stale: false,
        windows: [
          { id: "five_hour", label: "5h", percentRemaining: accountId === "seat" ? 64 : 0 },
        ],
      })),
    },
  };
}

const TITLES = Array.from({ length: 12 }, (_, i) => `Fix the importer, part ${i + 1}`);

let close = () => {};
afterEach(() => close());

/** Twelve started tasks on the Mac mini, each on its spent `max` account. */
function world() {
  const db = freshDatabase();
  const narrowings = { count: 0 };
  const signIns = new DeviceSignIns({
    devices: () => [{ ...MINI, pairedAt: 1 } as never],
    work: {
      ask: async () => {
        throw new Error("the cards read what the Mac mini last said");
      },
      onWorkDevice: () => () => {},
      inReach: () => true,
      version: () => undefined,
    },
    protectedIds: () => {
      narrowings.count += 1;
      return ["gpt-6.1-sol"];
    },
    emit: () => {},
    broadcastEvent: () => {},
  });
  signIns.changed(MINI.id, miniSays());
  // As the home composes the task projection's facts, the computers' sign-ins among them.
  const tasks = new TaskService({
    db,
    strict: true,
    now: () => NOW,
    readFacts: (read) => signIns.readProjection(read),
  });
  for (const [i, title] of TITLES.entries())
    seedTask(tasks, { id: `t${i + 1}`, title, status: "running", deviceId: MINI.id });
  const said = (deviceId: string) => signIns.lastSaid(deviceId);
  const up = new Map<string, { id: string; body?: string }>();
  let tick = () => {};
  startHomeClaudeCards({
    computerIds: () => [MINI.id],
    computers: () => computersSaying(said, { now: () => NOW, names: { [MINI.id]: MINI.name } }),
    selectors: () => computerSelectors(said, { now: () => NOW }),
    tasks,
    boundAccount: () => `max@${MINI.id}`,
    waitsToRun: () => false,
    router: { servedChoice: () => ({ model: CLAUDE_MODEL }) as never },
    supervisor: {
      moves: {
        switchAccount: async () => {
          throw new Error("no account there with room serves the work's model");
        },
      },
      cards: {
        hostCards: {
          raiseHostCard: (card: { id: string; body?: string }) => {
            up.set(card.id, card);
          },
          withdrawHostCard: (id: string) => {
            up.delete(id);
          },
        },
      },
    } as never,
    ticker: {
      register: (_name, _cadence, run) => {
        tick = () => run(NOW);
        return () => {};
      },
    },
    broadcastEvent: () => {},
  });
  close = () => {
    signIns.dispose();
    db.close();
  };
  return { tasks, narrowings, up, tick: () => tick() };
}

describe("the Claude account cards over work waiting on a spent account there", () => {
  it("narrows the computer's sign-ins once per tick, however much work waits", () => {
    const { narrowings, up, tick } = world();
    narrowings.count = 0;
    tick();
    expect(narrowings.count).toBe(1);
    // The tick read every waiting task: the switch card names each one.
    const body = up.get(`card-claude-switch-max@${MINI.id}`)?.body ?? "";
    for (const title of TITLES) expect(body).toContain(title);
  });

  it("narrows them once when a change to the task record looks again for moves", async () => {
    const { tasks, narrowings, tick } = world();
    tick();
    tasks.turns.setActivity("t1", "idle");
    narrowings.count = 0;
    await Promise.resolve();
    expect(narrowings.count).toBe(1);
  });
});
