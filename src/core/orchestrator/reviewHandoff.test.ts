import { type LiveValidation, liveValidationSchema } from "@shared/liveValidation";
import { describe, expect, it } from "vitest";
import { type ReviewBriefFacts, reviewBriefParts } from "./reviewBrief";
import { type ReviewRead, renderReviewHandoff, reviewRead } from "./reviewHandoff";

// INF-11899's plan, part b: a handoff inside the reviewer conversation that
// already read its assignment carries only what changed since that read.

const HEAD = "3851c9710cf926b09aea44ad4a2f30ce6606678f";
const NEXT = "6cc2fd64d29e03374c36e42e13555c4fd11cfd0f";
const BUILDER = "INF-9001";
const intent = {
  goal: "ignored: the host names the goal",
  userWords: "add a switch that stops every remote connection while it is on",
};

/**
 * A long-running review measured on its own record (INF-11458): one handoff
 * re-served its whole assignment, 42,580 characters, when only one
 * permission's state had moved at the same head. Its record then held 7
 * scenarios, 5 effect permissions and the newest review, and its checklist
 * 125 paths; the fixture below has that shape.
 */
const RECORDED_WHOLE_HANDOFF = 42_580;

const AREAS = ["helper", "orchestrator", "placed", "workspace", "forge"];
const checklist = [
  ...AREAS.flatMap((area) =>
    ["run", "update", "packageInstall", "policyReport", "remoteDoor", "pairing", "admission"].map(
      (name) => `src/core/${area}/${name}.ts`,
    ),
  ),
  ...AREAS.flatMap((area) =>
    ["run", "update", "policyReport", "remoteDoor", "pairing"].map(
      (name) => `src/core/${area}/${name}.test.ts`,
    ),
  ),
  ...["en", "de", "es", "fr", "ja", "ko", "pt-BR", "zh-CN"].flatMap((language) =>
    ["devices", "remote-access", "phone", "settings", "security", "pairing"].map(
      (page) => `docs-site/src/content/docs/${language}/${page}.md`,
    ),
  ),
  ...[
    "release-notes/changes/remote-off-switch.md",
    "docs/remote-access.md",
    "docs/helper.md",
    "src/shared/contract-changes/remote-off.md",
    "docs/contract.json",
  ],
].slice(0, 125);

const scenario = (id: string, note = "") => ({
  id,
  source: `Approved part ${id.length % 4}: local door only, no remote bind or admit`,
  importance: "required" as const,
  action: `Launch the isolated app with the switch already on and paired entries present, then exercise ${id} through local IPC and the CLI and inspect every listening boundary.${note}`,
  expected:
    "Local IPC and CLI answer; private and VPN addresses, the phone door and remote admission stay closed for the whole run.",
  adverse:
    "Saved pairings, candidate private and VPN addresses, and an invite attempt made while the switch is on.",
  environment: "Disposable Electron home and isolated TLS peers on one computer.",
  signal: "Local responses, listening observations and refusals in the kept transcript.",
  boundary: "Desktop startup, OS sockets, pairing and the CLI.",
});

const permission = (id: string, state: "requested" | "approved" | "started" | "succeeded") => ({
  request: {
    kind: "effect" as const,
    id,
    head: HEAD,
    scenario: "local-only-start",
    action: `Publish the reviewed task branch so the exact commit can run the remote-access desktop journey for ${id}`,
    destination: "The project's repository on its forge, the task's own branch",
    audience: "People who can read the public repository and its branch",
    visibility: "others" as const,
    persistent: true,
    purpose:
      "Run the committed portable Electron journey at its reviewed source version and collect the Devices evidence",
    lastingEffects:
      "The source commit becomes visible on the forge. This request does not dispatch a workflow or merge code.",
    cleanup:
      "Keep only the task branch needed for delivery; retire it through normal branch cleanup when delivery ends.",
    access: "The app's forge sign-in with permission to publish this task branch",
    preChange: false,
    prerequisitePublication: true,
  },
  scenario: scenario("local-only-start"),
  state,
  at: 1_796_900_000_000,
});

const finding = (id: string, file: string, line: number) => ({
  id,
  severity: "info" as const,
  file,
  line,
  text: "Settled without asking: the comment names the destination where the code runs on the source; the decision it records is right, so it stays a note.",
  action: "no-op" as const,
});

const review = (head: string) => ({
  kind: "review" as const,
  head,
  revision: 0,
  code: "clear" as const,
  findings: [
    finding("stop-comment-wording", "src/core/helper/run.ts", 987),
    finding("fetch-signal-duplicate", "src/core/helper/update.ts", 189),
    finding("package-install-gate", "src/core/helper/packageInstall.ts", 175),
    finding("policy-report-return", "src/core/helper/policyReport.test.ts", 1),
  ],
  coverage: "complete" as const,
  coverageReason: "The scenarios cover each part of the approved plan the user's words name.",
  effects: [],
  omitted: [],
  verdict: "inconclusive" as const,
  reason: "Code round: proof runs once after the code passes.",
  reviewer: "INF-9002",
  stateRevision: 21,
  at: 1_796_900_000_000,
  scenarioRevision: 4,
});

/** A proof run as the record keeps it, its evidence already kept. */
const run = (id: string, verdict: "go" | "inconclusive") => ({
  kind: "run" as const,
  id,
  head: HEAD,
  scenarioRevision: 4,
  completion: "complete" as const,
  verdict,
  reason: "The isolated app ran with the switch on; every listening boundary was read.",
  observations: [
    {
      scenario: "local-only-start",
      result: verdict === "go" ? ("pass" as const) : ("untested" as const),
      live: verdict === "go",
      actual: "Local IPC answered; no remote listener opened.",
      evidence: ["sockets"],
      standIns: [],
      unproven: [],
      attempted: [],
    },
  ],
  evidence: [
    {
      id: "sockets",
      description: "The listening sockets while the switch was on",
      digest: "a".repeat(64),
      bytes: 2048,
      file: "sockets.txt",
    },
  ],
  revision: 1,
  deviceId: null,
  at: 1_796_900_000_000,
});

const SCENARIOS = [
  "local-only-start",
  "switch-on-live",
  "switch-off-restores",
  "phone-door-closed",
  "invite-refused",
  "update-still-runs",
  "cli-reports-state",
];
const PERMISSIONS = ["journey-a", "journey-b", "journey-c", "journey-d", "journey-e"];

const record = (overrides: Partial<LiveValidation> = {}): LiveValidation =>
  liveValidationSchema.parse({
    stateRevision: 21,
    scenarioRevision: 4,
    scenarios: SCENARIOS.map((id) => scenario(id)),
    plans: [],
    runs: [],
    reviews: [review(HEAD)],
    permissions: PERMISSIONS.map((id) => permission(id, "approved")),
    ...overrides,
  });

const facts = (overrides: Partial<ReviewBriefFacts> = {}): ReviewBriefFacts => ({
  builderTitle: "Add a switch that stops every remote connection",
  branch: "inf/remote-off-switch",
  headSha: HEAD,
  changedFiles: checklist,
  builderReport:
    "Intent: the switch stops every remote connection. What changed: the journey's evidence step reads the new Devices row. Verified: the focused tests pass three times. Risk: low, one journey step. Not done: the proof run waits on the review.",
  validation: record(),
  history: [],
  ...overrides,
});

const handoff = (read: ReviewRead, now: ReviewBriefFacts, reportCarried = true) =>
  renderReviewHandoff({
    built: reviewBriefParts(intent, "queue-pr", now),
    facts: now,
    read,
    builder: BUILDER,
    reportCarried,
  });

const readOf = (at: ReviewBriefFacts) => reviewRead(reviewBriefParts(intent, "queue-pr", at), at);
const whole = (at: ReviewBriefFacts) =>
  reviewBriefParts(intent, "queue-pr", at)
    .parts.flatMap((part) => part.lines)
    .join("\n");

/** The entries a handoff names, read back from its own lines. */
function namedEntries(text: string | undefined): Map<string, unknown | null> {
  const named = new Map<string, unknown | null>();
  for (const line of text?.split("\n") ?? []) {
    const gone = /^- (.+): no longer in the record$/.exec(line);
    if (gone?.[1]) {
      named.set(gone[1], null);
      continue;
    }
    const entry = /^- ((?:scenario|run|permission) \S+|newest review): (\{.*\})$/.exec(line);
    if (entry?.[1] && entry[2]) named.set(entry[1], JSON.parse(entry[2]));
  }
  return named;
}

describe("renderReviewHandoff", () => {
  it("serves nothing when nothing the assignment holds changed since the read", () => {
    expect(handoff(readOf(facts()), facts())).toBeUndefined();
  });

  it("carries only the validation entry that changed since the read, by id", () => {
    const before = facts();
    const moved = record({
      stateRevision: 22,
      permissions: PERMISSIONS.map((id) =>
        permission(id, id === "journey-c" ? "started" : "approved"),
      ),
    });
    const text = handoff(readOf(before), facts({ validation: moved }));
    expect([...namedEntries(text)]).toEqual([
      ["permission journey-c", JSON.parse(JSON.stringify(moved.permissions[2]))],
    ]);
    expect(text).toContain("changed since state revision 21");
    for (const id of SCENARIOS) expect(text).not.toContain(`- scenario ${id}:`);
    for (const id of PERMISSIONS.filter((id) => id !== "journey-c"))
      expect(text).not.toContain(`"id":"${id}"`);
    expect(text).not.toContain("newest review");
    expect(text).not.toContain(checklist[0]);
    expect(text).not.toContain(before.builderReport);
  });

  it("stays under an eighth of the whole assignment the recorded handoff re-served", () => {
    const before = facts();
    // The fixture's whole assignment is the size the recorded handoff was.
    expect(whole(before).length).toBeGreaterThan(RECORDED_WHOLE_HANDOFF * 0.75);
    expect(whole(before).length).toBeLessThan(RECORDED_WHOLE_HANDOFF * 1.25);
    const moved = record({
      stateRevision: 22,
      permissions: PERMISSIONS.map((id) =>
        permission(id, id === "journey-c" ? "started" : "approved"),
      ),
    });
    const text = handoff(readOf(before), facts({ validation: moved })) ?? "";
    expect(text.length).toBeLessThan(RECORDED_WHOLE_HANDOFF / 8);
  });

  it("names the commits and paths since the read when the head moved, not the whole checklist", () => {
    const before = facts();
    const now = facts({
      headSha: NEXT,
      changedFiles: [...checklist.slice(1), "src/core/helper/remoteSwitch.ts"],
      builderReport: "Intent: the switch stops every remote connection. What changed: one fix.",
      sinceRead: {
        from: HEAD,
        ancestor: true,
        commits: [{ sha: NEXT, subject: "fix(helper): close the phone door before the bind" }],
        commitCount: 1,
        paths: ["src/core/helper/remoteSwitch.ts", checklist[0] as string],
        pathCount: 2,
      },
    });
    const text = handoff(readOf(before), now, false) ?? "";
    expect(text).toContain(`since you last read it in this conversation, at ${HEAD}`);
    expect(text).toContain(
      `Commits since ${HEAD}, newest first:\n- ${NEXT.slice(0, 12)} fix(helper): close the phone door before the bind`,
    );
    expect(text).toContain(
      `Paths new to the checklist since your last read:\n- "src/core/helper/remoteSwitch.ts"\nPaths no longer in the checklist:\n- ${JSON.stringify(checklist[0])}`,
    );
    expect(text).toContain(`The builder's newest report:\n${now.builderReport}`);
    expect(text).not.toContain(JSON.stringify(checklist[5]));
  });

  it("says a rewritten branch and an unread range by the git command that reads them", () => {
    const before = facts();
    const moved = { headSha: NEXT, builderReport: "Brought up to date." };
    const rewritten = handoff(
      readOf(before),
      facts({
        ...moved,
        sinceRead: {
          from: HEAD,
          ancestor: false,
          commits: [],
          commitCount: 0,
          paths: [],
          pathCount: 0,
        },
      }),
    );
    expect(rewritten).toContain(`The branch was rewritten since ${HEAD}`);
    expect(rewritten).toContain(`..${HEAD} `);
    const unread = handoff(readOf(before), facts(moved));
    expect(unread).toContain(`git log --oneline ${HEAD}..${NEXT}`);
  });

  it("points at the host handoff for a report it carries, and serves one it does not", () => {
    const before = facts();
    const now = facts({ builderReport: "Answered the finding: the comment now names the source." });
    expect(handoff(readOf(before), now, true)).toContain(
      "The builder's newest report is the host handoff above.",
    );
    expect(handoff(readOf(before), now, true)).not.toContain(now.builderReport);
    expect(handoff(readOf(before), now, false)).toContain(now.builderReport);
  });

  /**
   * Formal verification, bounded check. Rule: a handoff inside the same
   * reviewer conversation names every live-validation entry that changed
   * since its last read, so the entries it last read with the handoff's
   * changes applied give back the current record. The entries are read from
   * the record's own arrays, never through the code that builds the
   * handoff. Bound: one scenario, one run, one permission and the newest
   * review - each kind of entry the record holds - each absent or in one of
   * two versions: every pair of the 81 records, 6,561 pairs.
   */
  it("names every changed entry for every pair of records up to the bound", () => {
    const versions = [undefined, 1, 2] as const;
    const records: LiveValidation[] = [];
    for (const a of versions)
      for (const r of versions)
        for (const p of versions)
          for (const v of versions)
            records.push(
              record({
                stateRevision: records.length,
                scenarios: a ? [scenario("a", a === 2 ? " Then restart it." : "")] : [],
                runs: r ? [run("r", r === 1 ? "inconclusive" : "go")] : [],
                permissions: p ? [permission("p", p === 1 ? "approved" : "started")] : [],
                reviews: v ? [review(v === 1 ? HEAD : NEXT)] : [],
              }),
            );
    const entries = (at: LiveValidation) => {
      const newest = at.reviews.at(-1);
      return new Map<string, unknown>(
        JSON.parse(
          JSON.stringify([
            ...at.scenarios.map((entry) => [`scenario ${entry.id}`, entry]),
            ...at.runs.map((entry) => [`run ${entry.id}`, entry]),
            ...at.permissions.map((entry) => [`permission ${entry.request.id}`, entry]),
            ...(newest ? [["newest review", newest]] : []),
          ]),
        ),
      );
    };
    for (const before of records) {
      const read = readOf(facts({ validation: before }));
      for (const now of records) {
        const applied = entries(before);
        for (const [key, value] of namedEntries(handoff(read, facts({ validation: now })))) {
          if (value === null) applied.delete(key);
          else applied.set(key, value);
        }
        expect(Object.fromEntries(applied)).toEqual(Object.fromEntries(entries(now)));
      }
    }
  });
});
