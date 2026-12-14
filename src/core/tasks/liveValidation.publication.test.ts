import type {
  LiveValidation,
  ValidationPermission,
  ValidationScenario,
} from "@shared/liveValidation";
import { describe, expect, it } from "vitest";
import { decideValidation, earlyPublication, recordValidation } from "./liveValidation";

// INF-11899's part E, approved by the captain: docs/delivery-rigor.md ties a
// prerequisite publication's approval to the task's project and branch, so a
// later version of that branch publishes once the reviewer clears its code,
// with no new request or card. Another branch, project, destination or
// audience still asks, and an unknown earlier outcome blocks until reconciled.
const first = "4365027177a119085e76c23eafed3da2dc70430f";
const second = "14bad1988fae5a2f2a78b7cb3d0fdd12cde9b7e8";
const third = "3851c9710cf926b09aea44ad4a2f30ce6606678f";
const branch = { repoId: "b3483155", branch: "inf/managed-remote-access-narrow-d71d" };
const scenario: ValidationScenario = {
  id: "local-only-start",
  source: "Turning on the managed switch stops every remote connection.",
  importance: "required",
  action: "Start the app with the restriction set and saved pairings.",
  expected: "No remote transport starts.",
  adverse: "A saved pairing must not reconnect.",
  environment: "The project's desktop journey on its hosted runner.",
  signal: "The journey's Devices screenshot and its transport log.",
  boundary: "The packaged desktop app on the project's runner",
};
const publish = {
  kind: "effect" as const,
  id: "managed-remote-off-journey-source-43650271",
  head: first,
  scenario: scenario.id,
  action: "Publish the reviewed narrow branch so its desktop journey runs on the exact source",
  destination:
    "GitHub repository infinitary-labs/infinitary-apps, branch inf/managed-remote-access-narrow-d71d",
  audience: "People who can read the public repository, branch and its ordinary checks",
  visibility: "others" as const,
  persistent: true,
  purpose: "Prove desktop behavior and capture Devices after the managed switch takes effect",
  lastingEffects: "The narrow branch becomes public and its normal checks can start.",
  cleanup: "Keep the branch for delivery and retire it through normal branch cleanup.",
  access: "App-managed GitHub sign-in authorized to publish this project branch",
  preChange: false,
  prerequisitePublication: true,
  publication: branch,
};
const at = (head: string, publication: typeof branch | null = branch) => ({
  head,
  deviceId: null,
  at: 1,
  ...(publication ? { publication } : {}),
});

function plan(): LiveValidation {
  return recordValidation(
    undefined,
    { kind: "plan", previousRevision: 0, reason: "The captain's switch.", scenarios: [scenario] },
    at(first),
  );
}

/** The reviewer clears the code at this version, and every effect asked about. */
function clear(state: LiveValidation, head: string): LiveValidation {
  const effects = state.permissions.map((item) => item.request.id);
  return recordValidation(
    state,
    {
      kind: "review",
      head,
      revision: 0,
      code: "clear",
      coverage: "complete",
      coverageReason: "The scenario covers the captain's switch.",
      effects,
      omitted: [],
      verdict: "inconclusive",
      reason: "Read the whole change at this version.",
    },
    {
      ...at(head),
      reviewer: "reviewer",
      assignment: { head, revision: 0, scenarioRevision: state.scenarioRevision, effects },
    },
  );
}

/** The captain's click on the exact-action card at the first version. */
function approved(): LiveValidation {
  const asked = clear(
    recordValidation(plan(), { kind: "request", request: publish }, at(first)),
    first,
  );
  const bound = recordValidation(
    asked,
    { kind: "decision", request: publish.id, card: "publish-card", action: "publish-branch" },
    { ...at(first), decision: { offer: "offer" } },
  );
  return decideValidation(bound, {
    card: "publish-card",
    offer: "offer",
    action: "publish-branch",
    label: "Publish the branch",
    head: first,
    at: 2,
  });
}

const start = (evidence = "The worktree is clean and the push begins.") => ({
  kind: "effect-state" as const,
  request: publish.id,
  state: "started" as const,
  evidence,
});
const outcome = (state: "succeeded" | "failed" | "unknown") => ({
  kind: "effect-state" as const,
  request: publish.id,
  state,
  evidence: `The push ${state}.`,
});

function published(): LiveValidation {
  const started = recordValidation(approved(), start(), at(first));
  return recordValidation(started, outcome("succeeded"), at(first));
}

describe("INF-11911: one prerequisite publication approval covers its branch", () => {
  it("publishes a later version of the same branch under the earlier approval once its code is cleared", () => {
    const pushed = published();
    expect(() => recordValidation(pushed, start(), at(second))).toThrow(
      `The reviewer must clear the code at version ${second}`,
    );
    const cleared = clear(pushed, second);
    const again = recordValidation(cleared, start(), at(second));
    expect(again.permissions).toHaveLength(1);
    expect(again.permissions[0]).toMatchObject({ state: "started", request: { id: publish.id } });
    const done = recordValidation(again, outcome("succeeded"), at(second));
    // A third version rides the same yes as well, with no card in between.
    const third_ = recordValidation(clear(done, third), start(), at(third));
    expect(third_.permissions[0]?.state).toBe("started");
    expect(third_.permissions[0]?.decision?.card).toBe("publish-card");
  });

  it("refuses a new request for a branch the approval already covers, naming the approval to start", () => {
    const cleared = clear(published(), second);
    const asked = { ...publish, id: "managed-remote-off-repair-source-14bad198", head: second };
    expect(() =>
      recordValidation(cleared, { kind: "request", request: asked }, at(second)),
    ).toThrow(`approval ${publish.id} already covers publishing ${branch.branch}`);
  });

  it("ties a request that names no branch to the branch its version is published from", () => {
    const { publication: _named, ...unnamed } = publish;
    const asked = recordValidation(plan(), { kind: "request", request: unnamed }, at(first));
    expect(asked.permissions[0]?.request).toMatchObject({ publication: branch });
    const later = { ...unnamed, id: "managed-remote-off-repair-source-14bad198", head: second };
    const cleared = clear(published(), second);
    expect(() =>
      recordValidation(cleared, { kind: "request", request: later }, at(second)),
    ).toThrow(`approval ${publish.id} already covers publishing ${branch.branch}`);
  });

  it("asks again for another branch, project, destination or audience", () => {
    const cleared = clear(published(), second);
    const moved = { repoId: branch.repoId, branch: "inf/managed-remote-access-wider-d71d" };
    expect(() => recordValidation(cleared, start(), at(second, moved))).toThrow(
      "Another branch or project asks with a new request",
    );
    expect(() =>
      recordValidation(cleared, start(), at(second, { ...branch, repoId: "a0000001" })),
    ).toThrow("of another project");
    expect(() => recordValidation(cleared, start(), at(second, null))).toThrow(
      "this version is published from no branch",
    );
    for (const change of [
      { publication: moved },
      { destination: "GitHub repository infinitary-labs/infinitary-apps, a fork" },
      { audience: "Everyone who can read the project's releases" },
    ]) {
      const asked = { ...publish, id: "another-publication", head: second, ...change };
      const requested = recordValidation(
        cleared,
        { kind: "request", request: asked },
        at(second, asked.publication ?? null),
      );
      expect(requested.permissions.at(-1)).toMatchObject({
        state: "requested",
        request: { id: "another-publication" },
      });
    }
  });

  it("asks for a branch the version is not published from, even when an approval covers that branch", () => {
    // INF-10458's shape: its approvals name the narrow branch while the record
    // still names the branch it started on; the covering refusal and the
    // start both read the branch the version is published from.
    const cleared = clear(published(), second);
    const elsewhere = { repoId: branch.repoId, branch: "inf/managed-remote-access-wider-d71d" };
    const asked = { ...publish, id: "another-publication", head: second };
    expect(
      recordValidation(
        cleared,
        { kind: "request", request: asked },
        at(second, elsewhere),
      ).permissions.at(-1),
    ).toMatchObject({ state: "requested" });
  });

  it("retries a failed publication at the version asked about and never republishes a published one there", () => {
    const failed = recordValidation(
      recordValidation(approved(), start(), at(first)),
      outcome("failed"),
      at(first),
    );
    expect(recordValidation(failed, start(), at(first)).permissions[0]?.state).toBe("started");
    expect(() => recordValidation(published(), start(), at(first))).toThrow(
      "publish again only at a later version",
    );
  });

  it("holds every publication of the branch while an earlier outcome is unknown, until it is reconciled", () => {
    const sent = recordValidation(
      recordValidation(approved(), start(), at(first)),
      outcome("unknown"),
      at(first),
    );
    const cleared = clear(sent, second);
    expect(() => recordValidation(cleared, start(), at(second))).toThrow("has no known outcome");
    expect(() =>
      recordValidation(
        cleared,
        { kind: "request", request: { ...publish, id: "a-new-ask", head: second } },
        at(second),
      ),
    ).toThrow("has no known outcome");
    expect(earlyPublication(cleared, second, true, branch)).toBeUndefined();
    const reconciled = recordValidation(cleared, outcome("succeeded"), at(second));
    expect(recordValidation(reconciled, start(), at(second)).permissions[0]?.state).toBe("started");
  });

  it("lets open_change consume an unused approval at a later cleared version, and only an unused one before a change is open", () => {
    const unused = approved();
    expect(earlyPublication(unused, second, false, branch)).toBeUndefined();
    const cleared = clear(unused, second);
    expect(earlyPublication(cleared, second, false, branch)?.request.id).toBe(publish.id);
    expect(earlyPublication(cleared, second, false)).toBeUndefined();
    expect(
      earlyPublication(cleared, second, false, { ...branch, branch: "inf/another-branch" }),
    ).toBeUndefined();
    // Once the branch was published, a change with nothing open, such as one
    // that merges in a batch, keeps its own route instead of opening a draft.
    const pushedThenCleared = clear(published(), second);
    expect(earlyPublication(pushedThenCleared, second, false, branch)).toBeUndefined();
    expect(earlyPublication(pushedThenCleared, second, true, branch)?.request.id).toBe(publish.id);
  });

  // Formal verification, bounded check. The rule, from part E's goal and
  // docs/delivery-rigor.md: a prerequisite publication starts at a version
  // only when the captain approved a publication of the project and branch
  // the version is published from, the reviewer cleared the code at that
  // version, and no publication of that branch has an unknown outcome. At
  // the version the captain was asked about, an unused approval starts and a
  // failed one may be retried, but a published one does not start again;
  // at a later version, an approval that was approved, published or failed
  // starts.
  it("starts a publication exactly when the rule allows, for every combination of state, version, branch, project, clearance and an unresolved sibling", () => {
    const states: ValidationPermission["state"][] = [
      "requested",
      "approved",
      "declined",
      "expired",
      "started",
      "succeeded",
      "failed",
      "unknown",
    ];
    let cases = 0;
    for (const state of states)
      for (const version of [first, second])
        for (const sameBranch of [true, false])
          for (const sameProject of [true, false])
            for (const cleared of [true, false])
              for (const sibling of [false, true]) {
                cases++;
                let record = approved();
                if (cleared && version !== first) record = clear(record, version);
                const shaped = structuredClone(record);
                shaped.permissions[0]!.state = state;
                if (sibling)
                  shaped.permissions.push({
                    ...structuredClone(shaped.permissions[0]!),
                    request: { ...publish, id: "earlier-unknown-push", head: first },
                    state: "unknown",
                  });
                // approved() clears the first version; with its review gone, nothing clears it.
                if (!cleared && version === first) shaped.reviews = [];
                const context = at(version, {
                  repoId: sameProject ? branch.repoId : "a0000001",
                  branch: sameBranch ? branch.branch : "inf/another-branch",
                });
                const usable =
                  version === first
                    ? state === "approved" || state === "failed"
                    : state === "approved" || state === "succeeded" || state === "failed";
                const expected = usable && sameBranch && sameProject && cleared && !sibling;
                let started = false;
                try {
                  started =
                    recordValidation(shaped, start(), context).permissions[0]?.state === "started";
                } catch {
                  started = false;
                }
                expect({
                  state,
                  version,
                  sameBranch,
                  sameProject,
                  cleared,
                  sibling,
                  started,
                }).toEqual({
                  state,
                  version,
                  sameBranch,
                  sameProject,
                  cleared,
                  sibling,
                  started: expected,
                });
              }
    expect(cases).toBe(256);
  });
});
