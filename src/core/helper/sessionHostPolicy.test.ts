import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PROTOCOL_VERSION } from "@shared/ipc";
import { type EffectivePolicy, NO_POLICY } from "@shared/managedPolicy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { scriptedClaudeWorld } from "../../../tests/helpers/scriptedClaudeContract";
import {
  api,
  model,
  placed,
  sessionHostHooks,
  TASK,
} from "../../../tests/helpers/sessionHostWorld";
import { PersonalSync } from "../placed/personalSync";
import { HomePersonalSet } from "../session/homePersonalSet";

/**
 * A computer that runs work adds its own administrator's policy to what its
 * home read for a task (docs/managed-policy.md, from the approved plan for
 * organizations adopting the app): with `disablePersonalResources` set only
 * here, a crewmate reads neither the home's kept set nor this computer's own
 * home folder, and with `disableRepositorySkills` set only here it lists no
 * skill from the working copy while its AGENTS.md still loads. Real Pi
 * serves the conversation over the real pairing and connection.
 */

sessionHostHooks();

function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function plantSkill(root: string, name: string): void {
  put(
    join(root, name, "SKILL.md"),
    `---\nname: ${name}\ndescription: The ${name} skill.\n---\nFollow ${name}.\n`,
  );
}

let turns = 0;
let opens = 0;

async function served(at: Awaited<ReturnType<typeof placed>>): Promise<string> {
  turns++;
  const asked = api.requests.length;
  const endsBefore = endsOf(at);
  model([{ text: "Done." }]);
  await at.order("inf:session:prompt", [{ orderId: `rows:${turns}`, task: TASK, text: "Go." }]);
  // A fresh conversation numbers its turns from 1 again, so its turn number
  // cannot tell its end from the last one's: count the ends instead. The next
  // fresh open is refused while this turn still runs.
  await expect.poll(() => api.requests.length, { timeout: 5_000 }).toBeGreaterThan(asked);
  await expect.poll(() => endsOf(at), { timeout: 5_000 }).toBeGreaterThan(endsBefore);
  return JSON.stringify(api.requests.at(asked)?.body?.system ?? "");
}

function endsOf(at: Awaited<ReturnType<typeof placed>>): number {
  return at.home.events.filter((record) => record.event.type === "turn_ended").length;
}

async function open(
  at: Awaited<ReturnType<typeof placed>>,
  spec: Record<string, unknown> = {},
): Promise<void> {
  // Each key applies at a conversation's next open, so each reading opens afresh.
  opens++;
  await at.order("inf:session:open", [
    {
      orderId: `open:${TASK}:${opens}`,
      task: TASK,
      spec: { ...at.spec, ...spec, ...(opens > 1 ? { fresh: true } : {}) },
    },
  ]);
}

describe("a computer's own policy on what its crewmates read", () => {
  beforeEach(() => {
    opens = 0;
  });

  it("reads neither the home's kept set nor its own home folder under its own disablePersonalResources", async () => {
    const own = scratchDir("infinitary-policy-computer-");
    put(join(own, "AGENTS.md"), "The computer's own rule.\n");
    plantSkill(join(own, ".agents", "skills"), "computer-rivets");
    vi.stubEnv("HOME", own);
    const home = scratchDir("infinitary-policy-home-");
    put(join(home, "AGENTS.md"), "The home's rule.\n");
    plantSkill(join(home, ".agents", "skills"), "home-rivets");

    let policy: EffectivePolicy = NO_POLICY;
    const at = await placed({
      homeChanges: ["personal-sync"],
      personal: true,
      policy: () => policy,
    });
    const set = new HomePersonalSet({
      enabled: () => true,
      saved: { get: () => undefined, set: () => {} },
      now: () => Date.now(),
      home,
    });
    const sync = new PersonalSync({
      devices: {
        ask: async (_device, channel, args) => at.order(channel as "inf:session:personal", args),
        inReach: () => true,
        version: () => ({
          contract: PROTOCOL_VERSION,
          takesWork: true,
          changes: ["personal-sync"],
        }),
      },
      personal: set,
      log: () => {},
    });
    sync.heard(at.deviceId, (await at.order("inf:session:roster", [])).personal);
    await sync.bring(at.deviceId);

    // Without the key the home's kept set is read.
    await open(at, { personalResources: true });
    const before = await served(at);
    expect(before).toContain("The home's rule.");
    expect(before).toContain("<name>home-rivets</name>");

    policy = { ...NO_POLICY, disablePersonalResources: true };
    await open(at, { personalResources: true });
    const after = await served(at);
    for (const absent of [
      "The home's rule.",
      "home-rivets",
      "The computer's own rule.",
      "computer-rivets",
    ]) {
      expect(after, absent).not.toContain(absent);
    }
    expect(at.opened.at(-1)?.personalResources).toBe(false);
  });

  it("lists no working-copy skill under its own disableRepositorySkills, or the home's, and still loads AGENTS.md", async () => {
    vi.stubEnv("HOME", scratchDir("infinitary-policy-computer-"));
    let policy: EffectivePolicy = NO_POLICY;
    const at = await placed({ policy: () => policy });
    await open(at);
    const cwd = at.opened.at(-1)?.cwd as string;
    put(join(cwd, "AGENTS.md"), "The project's rule.\n");
    plantSkill(join(cwd, ".claude", "skills"), "project-rivets");

    await open(at);
    const before = await served(at);
    expect(before).toContain("The project's rule.");
    expect(before).toContain("<name>project-rivets</name>");

    policy = { ...NO_POLICY, disableRepositorySkills: true };
    await open(at);
    const own = await served(at);
    expect(own).toContain("The project's rule.");
    expect(own).not.toContain("project-rivets");

    policy = NO_POLICY;
    await open(at, { noRepositorySkills: true });
    const homes = await served(at);
    expect(homes).toContain("The project's rule.");
    expect(homes).not.toContain("project-rivets");
  });
});

/**
 * One function holds a session to its own computer's policy, the strictest
 * winning (INF-11366's approved plan, part 5; docs/managed-policy.md, "A
 * session's own computer"): a home that sends no approval no longer gives a
 * crewmate there Full access its policy does not allow, and a runbook the
 * home served that this computer's policy keeps off opens nothing.
 */
describe("a computer's own policy on a session's approval and runbooks", () => {
  beforeEach(() => {
    opens = 0;
  });

  const REVIEW = { environment: [], allow: [], soft_deny: [], hard_deny: ["Never push to main"] };

  it("opens a Claude crewmate under its own Automatic review when the home sends no approval, and keeps a stricter mode the home sent", async () => {
    vi.stubEnv("HOME", scratchDir("infinitary-policy-computer-"));
    const claude = await scriptedClaudeWorld();
    let policy: EffectivePolicy = {
      ...NO_POLICY,
      allowedApprovalModes: ["auto"],
      autoReview: REVIEW,
    };
    const at = await placed({ claude, policy: () => policy });
    try {
      await open(at, { binding: { backend: "claude" }, model: claude.model });
      const opened = at.opened.at(-1);
      expect(opened?.approval?.()).toEqual({ mode: "auto", autoReview: REVIEW });

      policy = NO_POLICY;
      expect(opened?.approval?.()).toEqual({ mode: "full" });

      await open(at, {
        binding: { backend: "claude" },
        model: claude.model,
        approval: { mode: "ask" },
      });
      expect(at.opened.at(-1)?.approval?.()).toEqual({ mode: "ask" });
    } finally {
      if (!claude.released()) claude.endClient();
    }
  });

  it("refuses a crewmate on another model, at its open and at each prompt, while its own policy keeps the crew outside Full access", async () => {
    vi.stubEnv("HOME", scratchDir("infinitary-policy-computer-"));
    let policy: EffectivePolicy = { ...NO_POLICY, allowedApprovalModes: ["auto", "ask"] };
    const at = await placed({ policy: () => policy });
    const asked = api.requests.length;
    await expect(open(at)).rejects.toThrow(/only a Claude model works under that/);
    expect(at.opened).toHaveLength(0);

    policy = NO_POLICY;
    await open(at);
    expect(await served(at)).toContain("You are a crewmate on another Mac.");
    expect(api.requests.length).toBe(asked + 1);

    policy = { ...NO_POLICY, allowedApprovalModes: ["ask"] };
    await expect(
      at.order("inf:session:prompt", [{ orderId: "rows:tightened", task: TASK, text: "Go." }]),
    ).rejects.toThrow(/only a Claude model works under that/);
    expect(api.requests.length).toBe(asked + 1);
  });

  // INF-10838: a home with the action gate decides each call of a crewmate on any model.
  it("opens a crewmate on another model under its own stricter policy when the home decides its calls through the action gate", async () => {
    vi.stubEnv("HOME", scratchDir("infinitary-policy-computer-"));
    const policy: EffectivePolicy = { ...NO_POLICY, allowedApprovalModes: ["ask"] };
    const at = await placed({ homeChanges: ["action-gate"], policy: () => policy });
    await open(at);
    const opened = at.opened.at(-1);
    expect(opened?.approval?.()).toEqual({ mode: "ask" });
    expect(opened?.actionGate).toBeTypeOf("function");
    const asked = api.requests.length;
    await at.order("inf:session:prompt", [{ orderId: "rows:gated", task: TASK, text: "Go." }]);
    await expect.poll(() => api.requests.length, { timeout: 5_000 }).toBeGreaterThan(asked);
  });

  it("refuses a runbook the home served that its own policy keeps off, and opens with it once the lock is gone", async () => {
    vi.stubEnv("HOME", scratchDir("infinitary-policy-computer-"));
    let policy: EffectivePolicy = { ...NO_POLICY, runbooks: { "team-deploys": false } };
    const at = await placed({ homeChanges: ["session-policy"], policy: () => policy });
    const runbooks = [
      { id: "careful-change", source: "builtin" },
      { id: "team-deploys", source: "installed" },
    ];
    const runbookSkills = [
      {
        name: "team-deploys",
        files: {
          "SKILL.md":
            "---\nname: team-deploys\ndescription: Deploy the team's way.\n---\nDeploy.\n",
        },
      },
    ];
    await expect(open(at, { runbooks, runbookSkills })).rejects.toThrow(
      "This computer's administrator policy keeps the runbooks team-deploys off",
    );
    expect(at.opened).toHaveLength(0);

    // A runbook the home left out, or one the lock keeps on, opens as sent.
    await open(at, { runbooks: runbooks.slice(0, 1) });
    expect(at.opened).toHaveLength(1);

    policy = { ...NO_POLICY, runbooks: { "team-deploys": true } };
    await open(at, { runbooks, runbookSkills });
    expect(at.opened.at(-1)?.runbookSkills?.map(({ name }) => name)).toEqual(["team-deploys"]);
  });

  it("refuses the person's own runbook under its own disablePersonalResources", async () => {
    vi.stubEnv("HOME", scratchDir("infinitary-policy-computer-"));
    const at = await placed({
      homeChanges: ["session-policy"],
      policy: () => ({ ...NO_POLICY, disablePersonalResources: true }),
    });
    await expect(open(at, { runbooks: [{ id: "my-notes", source: "personal" }] })).rejects.toThrow(
      "keeps the runbooks my-notes off",
    );
    await open(at, { runbooks: [{ id: "careful-change", source: "builtin" }] });
    expect(at.opened).toHaveLength(1);
  });

  it("refuses a home that names no runbooks while its own policy locks one off", async () => {
    vi.stubEnv("HOME", scratchDir("infinitary-policy-computer-"));
    const at = await placed({
      policy: () => ({ ...NO_POLICY, runbooks: { "team-deploys": false } }),
    });
    await expect(open(at)).rejects.toThrow("its home does not name the runbooks it serves");
    expect(at.opened).toHaveLength(0);
  });
});
