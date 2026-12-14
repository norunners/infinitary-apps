import { mergeWait } from "@shared/batches";
import { expect, it, vi } from "vitest";
import { failed, passed, REPO, setup } from "../../../tests/helpers/batchesHarness";
import { ForgeError } from "../forge";

const deliveredHead = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const supersededNumber = 42;
const approvedChange = {
  taskId: "date-parser",
  branch: "inf/date-parser",
  head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
  title: "fix(parser): read dates with a time zone",
  body: "Dates with a time zone are read as written.",
  at: 1000,
};

// Intent: the approved receipt repair requires the delivered source version to match
// the approved batch before its tasks receive successful delivery records.
it.each([
  { name: "a different source version in the merge answer", reportHead: true, readableHead: true },
  { name: "a different source version in readback", reportHead: false, readableHead: true },
  { name: "no identifiable delivered source version", reportHead: false, readableHead: false },
])("does not settle approved members after $name", async ({ reportHead, readableHead }) => {
  const home = setup();
  await home.approve(approvedChange);
  await home.pass();
  const approved = home.open();
  const putIn = home.forge.putIn.bind(home.forge);
  vi.spyOn(home.forge, "putIn").mockImplementation(async (change, head, way) => {
    const pull = home.host.pulls.get(change.number as number);
    if (!pull) throw new Error("The batch pull request is missing");
    home.host.carried.set(deliveredHead, [
      { sha: deliveredHead, title: "fix(parser): handle a different date format" },
    ]);
    home.host.branches.set(approved.branch, deliveredHead);
    pull.head = deliveredHead;
    const result = await putIn(change, head, way);
    return reportHead ? { ...result, mergedHead: deliveredHead } : result;
  });
  const readPull = home.forge.pull?.bind(home.forge);
  if (!readPull) throw new Error("The host must support pull-request readback");
  vi.spyOn(home.forge, "pull").mockImplementation(async (number) => {
    const pull = await readPull(number);
    return pull.merged && !readableHead ? { ...pull, headSha: "" } : pull;
  });
  home.host.report([passed("build")]);
  home.host.ready("clean");
  await home.pass();

  expect(home.host.merges).toHaveLength(1);
  expect(home.record().receipts).toEqual([]);
  expect(home.heard.settled).toEqual([]);
  expect(home.heard.landedReads).toBe(0);
  expect(home.host.branches.has(approved.branch)).toBe(true);
  await home.pass();
  await home.restart();
  expect(home.record().receipts).toEqual([]);
  expect(home.heard.settled).toEqual([]);
  expect(home.host.merges).toHaveLength(1);
});

// Intent: the receipt-integrity repair keeps a successful write read-only until
// its source version is confirmed, even across a restart.
it.each(["open", "closed", "unreadable"] as const)(
  "keeps a successful write read-only after %s readbacks",
  async (reading) => {
    const home = setup();
    await home.approve(approvedChange);
    await home.pass();
    const approved = home.open();
    const putIn = home.forge.putIn.bind(home.forge);
    const readPull = home.forge.pull?.bind(home.forge);
    if (!readPull) throw new Error("The host must support pull-request readback");
    let sent = false;
    vi.spyOn(home.forge, "putIn").mockImplementation(async (...args) => {
      const result = await putIn(...args);
      sent = true;
      return result;
    });
    vi.spyOn(home.forge, "pull").mockImplementation(async (number) => {
      const pull = await readPull(number);
      if (!sent) return pull;
      if (reading === "unreadable") throw new ForgeError("transient", "Readback is unavailable");
      return { ...pull, state: reading, merged: false };
    });
    home.host.report([passed("build")]);
    home.host.ready("clean");
    await home.pass();
    await home.pass();
    expect(home.record().receipts).toEqual([]);
    expect(home.open().hold).toBeUndefined();
    await home.restart();
    await home.batches.answer(REPO, { action: "try-again", head: approved.head });
    expect(home.open().branch).toBe(approved.branch);
    expect(home.heard.pushes).toHaveLength(1);
    expect(home.record().receipts).toEqual([]);
    expect(home.heard.settled).toEqual([]);
    expect(home.host.merges).toHaveLength(1);
  },
);

// Intent: receipt integrity requires the reported endpoint and squash choice to
// survive delayed confirmation, independently of later merge settings.
it("keeps the reported squash receipt and credit endpoint through delayed confirmation", async () => {
  const home = setup({ squash: true, rebase: false, merge: false });
  await home.approve({ ...approvedChange, number: supersededNumber });
  await home.pass();
  const approved = home.open();
  home.host.pulls.set(supersededNumber, {
    ...approvedChange,
    number: supersededNumber,
    state: "open",
    merged: false,
    readiness: "clean",
  });
  const putIn = home.forge.putIn.bind(home.forge);
  const readPull = home.forge.pull?.bind(home.forge);
  if (!readPull) throw new Error("The host must support pull-request readback");
  let sent = false;
  let delayed = true;
  vi.spyOn(home.forge, "putIn").mockImplementation(async (...args) => {
    const result = await putIn(...args);
    sent = true;
    return result;
  });
  vi.spyOn(home.forge, "pull").mockImplementation(async (number) => {
    const pull = await readPull(number);
    if (!sent) return pull;
    return delayed ? { ...pull, state: "open", merged: false } : { ...pull, mergedSha: undefined };
  });
  home.host.report([passed("build")]);
  home.host.ready("clean");
  await home.pass();
  const actualMerge = home.host.main.at(-1)?.sha;
  expect(actualMerge).toBeTypeOf("string");
  home.host.ways = { squash: false, rebase: true, merge: true };
  await home.restart();
  expect(home.record().receipts).toEqual([]);
  expect(home.host.notes).toEqual([]);
  expect(home.host.pulls.get(supersededNumber)?.state).toBe("open");
  expect(home.host.branches.get(approved.branch)).toBe(approved.head);
  expect(home.heard.pushes).toHaveLength(1);
  expect(home.heard.settled).toEqual([]);
  delayed = false;
  await home.pass();
  expect(home.record().receipts).toEqual([
    expect.objectContaining({ taskId: approvedChange.taskId, sha: actualMerge }),
  ]);
  expect(home.heard.creditMerged).toEqual([actualMerge]);
  expect(home.heard.landedReads).toBe(0);
  expect(home.heard.settled).toEqual([[approvedChange.taskId]]);
  expect(home.host.merges).toHaveLength(1);
});

// Intent: source-bound receipts cannot reuse an endpoint explicitly attributed
// to another source, even if a later read omits the endpoint after restart.
it.each([
  { way: "squash", source: "write" },
  { way: "rebase", source: "write" },
  { way: "squash", source: "readback" },
  { way: "rebase", source: "readback" },
  { way: "squash", source: "follow" },
  { way: "rebase", source: "follow" },
] as const)(
  "keeps a $way merge read-only with a conflicting $source report",
  async ({ way, source }) => {
    const home = setup({ squash: way === "squash", rebase: way === "rebase", merge: false });
    await home.approve({ ...approvedChange, number: supersededNumber });
    await home.pass();
    const approved = home.open();
    home.host.pulls.set(supersededNumber, {
      ...approvedChange,
      number: supersededNumber,
      state: "open",
      merged: false,
      readiness: "clean",
    });
    const putIn = home.forge.putIn.bind(home.forge);
    const readPull = home.forge.pull?.bind(home.forge);
    if (!readPull) throw new Error("The host must support pull-request readback");
    vi.spyOn(home.forge, "putIn").mockImplementation(async (...args) => {
      await putIn(...args);
      return { sha: deliveredHead, ...(source === "write" ? { mergedHead: deliveredHead } : {}) };
    });
    let phase: "pending" | "other" | "matching" | "reconciled" =
      source === "follow" ? "pending" : "other";
    vi.spyOn(home.forge, "pull").mockImplementation(async (number) => {
      const pull = await readPull(number);
      if (!pull.merged || phase === "reconciled") return pull;
      if (phase === "pending") return { ...pull, state: "open", merged: false };
      return phase === "other"
        ? { ...pull, headSha: deliveredHead, mergedSha: deliveredHead }
        : { ...pull, mergedSha: undefined };
    });
    home.host.report([passed("build")]);
    home.host.ready("clean");
    await home.pass();
    if (source === "follow") {
      phase = "other";
      await home.pass();
    }
    phase = "matching";
    await home.restart();
    await home.pass();
    expect(home.record().receipts).toEqual([]);
    expect(home.heard.creditMerged).toEqual([]);
    expect(home.heard.landedReads).toBe(0);
    expect(home.heard.settled).toEqual([]);
    expect(home.host.notes).toEqual([]);
    expect(home.host.pulls.get(supersededNumber)?.state).toBe("open");
    expect(home.host.branches.get(approved.branch)).toBe(approved.head);
    expect(home.host.merges).toHaveLength(1);
    phase = "reconciled";
    await home.pass();
    expect(home.record().receipts).toEqual([
      expect.objectContaining({ taskId: approvedChange.taskId, sha: home.host.main.at(-1)?.sha }),
    ]);
    expect(home.heard.creditMerged).toEqual([home.host.main.at(-1)?.sha]);
    expect(home.heard.settled).toEqual([[approvedChange.taskId]]);
    expect(home.host.notes.map(({ number }) => number)).toEqual([supersededNumber]);
    expect(home.host.branches.has(approved.branch)).toBe(false);
    expect(home.host.merges).toHaveLength(1);
  },
);

// Intent: delivery verification retains every explicitly foreign endpoint,
// rather than forgetting earlier attribution when another raw report arrives.
it("does not forget an earlier foreign endpoint after another source report and restart", async () => {
  const home = setup({ squash: true, merge: false, rebase: false });
  await home.approve(approvedChange);
  await home.pass();
  const putIn = home.forge.putIn.bind(home.forge);
  const read = home.forge.pull?.bind(home.forge);
  if (!read) throw new Error("Readback is required");
  const secondSource = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  const secondEndpoint = "cccccccccccccccccccccccccccccccccccccccc";
  let phase: "second" | "old" | "valid" = "second";
  vi.spyOn(home.forge, "putIn").mockImplementation(async (...args) => {
    await putIn(...args);
    return { sha: deliveredHead, mergedHead: deliveredHead };
  });
  vi.spyOn(home.forge, "pull").mockImplementation(async (id) => {
    const pull = await read(id);
    if (!pull.merged || phase === "valid") return pull;
    return phase === "second"
      ? { ...pull, headSha: secondSource, mergedSha: secondEndpoint }
      : { ...pull, mergedSha: deliveredHead };
  });
  home.host.report([passed("build")]);
  home.host.ready("clean");
  await home.pass();
  await home.pass();
  phase = "old";
  await home.restart();
  expect(home.record().receipts).toEqual([]);
  expect(home.heard.creditMerged).toEqual([]);
  phase = "valid";
  await home.pass();
  expect(home.record().receipts).toEqual([
    expect.objectContaining({ taskId: approvedChange.taskId, sha: home.host.main.at(-1)?.sha }),
  ]);
  expect(home.host.merges).toHaveLength(1);
});

// Intent: a source-only report cannot attribute an endpoint whose source was unknown.
it("preserves unknown-source fallback after a source-only foreign reading", async () => {
  const home = setup({ squash: true, merge: false, rebase: false });
  await home.approve(approvedChange);
  await home.pass();
  const read = home.forge.pull?.bind(home.forge);
  if (!read) throw new Error("Readback is required");
  let matching = false;
  vi.spyOn(home.forge, "pull").mockImplementation(async (id) => {
    const pull = await read(id);
    return pull.merged
      ? { ...pull, headSha: matching ? pull.headSha : deliveredHead, mergedSha: undefined }
      : pull;
  });
  home.host.report([passed("build")]);
  home.host.ready("clean");
  await home.pass();
  expect(home.record().receipts).toEqual([]);
  matching = true;
  await home.restart();
  expect(home.record().receipts).toEqual([
    expect.objectContaining({ taskId: approvedChange.taskId, sha: home.host.main.at(-1)?.sha }),
  ]);
});

// Intent: receipts consume the ordered members and words actually sent, while
// approval changes during verification belong only to future work.
it.each(["withdraw", "approval", "replace", "reword"] as const)(
  "keeps sent receipt members stable through %s during delayed readback",
  async (change) => {
    const home = setup({ rebase: true, squash: false, merge: false });
    const last = {
      ...approvedChange,
      taskId: "date-reports",
      branch: "inf/date-reports",
      head: deliveredHead,
      at: 1001,
    };
    await Promise.all([home.approve(approvedChange), home.approve(last)]);
    await home.pass();
    const sentMembers = [approvedChange, last].map(({ taskId, head, title, body }) => ({
      taskId,
      head,
      title,
      body,
    }));
    expect(home.members()).toEqual([approvedChange.taskId, last.taskId]);
    const read = home.forge.pull?.bind(home.forge);
    if (!read) throw new Error("Readback is required");
    let matching = false;
    vi.spyOn(home.forge, "pull").mockImplementation(async (id) => {
      const pull = await read(id);
      return pull.merged && !matching ? { ...pull, state: "open", merged: false } : pull;
    });
    home.host.report([passed("build")]);
    home.host.ready("clean");
    await home.pass();
    expect(home.open().unconfirmed?.result).toBeDefined();
    if (change === "withdraw") await home.batches.withdraw(REPO, last.taskId);
    if (change === "approval") home.approvals.delete(last.taskId);
    if (change === "replace")
      await home.approve({ ...last, head: "dddddddddddddddddddddddddddddddddddddddd" });
    if (change === "reword")
      await home.batches.revise(REPO, { ...last, title: "fix(reports): summarize dates" });
    await home.pass();
    await home.restart();
    expect(home.record().receipts).toEqual([]);
    expect(home.heard.landedMembers).toEqual([]);
    if (change === "replace")
      expect(home.record().line).toEqual([
        expect.objectContaining({
          taskId: last.taskId,
          head: "dddddddddddddddddddddddddddddddddddddddd",
        }),
      ]);
    matching = true;
    await home.pass();
    expect(
      home.heard.landedMembers.map((members) =>
        members.map(({ taskId, head, title, body }) => ({ taskId, head, title, body })),
      ),
    ).toEqual([sentMembers]);
    expect(home.record().receipts.map(({ taskId, head }) => ({ taskId, head }))).toEqual(
      sentMembers.map(({ taskId, head }) => ({ taskId, head })),
    );
    expect(home.host.merges).toHaveLength(1);
  },
);

// Intent: accepted delivery facts survive failed receipt preparation, not just failed confirmation.
it.each(
  (["direct", "delayed"] as const).flatMap((entry) =>
    (
      [
        { way: "rebase", failAt: 1, failure: "the target-branch read fails" },
        { way: "rebase", failAt: 2, failure: "interrupted after receipt lookup" },
        { way: "squash", failAt: 1, failure: "the target-branch read fails" },
      ] as const
    ).map((preparation) => ({ entry, ...preparation })),
  ),
)("retains a matching $entry $way result when $failure", async ({ entry, way, failAt }) => {
  let sent = false;
  let phase: "matching" | "foreign" | "open" | "source-only" =
    entry === "direct" ? "matching" : "foreign";
  let preparationReads = 0;
  let fail = true;
  const home = setup(
    { squash: way === "squash", rebase: way === "rebase", merge: false },
    {
      beforeCreditRead: () => {
        if (sent && phase === "matching" && fail && failAt === 2) {
          preparationReads += 1;
          throw new Error("Completion interrupted after receipt lookup");
        }
      },
    },
  );
  await home.approve({ ...approvedChange, number: supersededNumber });
  await home.pass();
  const approved = home.open();
  home.host.pulls.set(supersededNumber, {
    ...approvedChange,
    number: supersededNumber,
    state: "open",
    merged: false,
    readiness: "clean",
  });
  const send = home.forge.putIn.bind(home.forge);
  const read = home.forge.pull?.bind(home.forge);
  if (!read) throw new Error("Missing request reader");
  const branch = home.forge.defaultBranch.bind(home.forge);
  let endpoint: string | undefined;
  vi.spyOn(home.forge, "putIn").mockImplementation(async (...args) => {
    const answer = await send(...args);
    if (!answer) throw new Error("The fixture did not return its successful merge result");
    endpoint = answer.sha;
    sent = true;
    return entry === "direct"
      ? { ...answer, mergedHead: approved.head }
      : { ...answer, sha: deliveredHead, mergedHead: deliveredHead };
  });
  vi.spyOn(home.forge, "pull").mockImplementation(async (number) => {
    const answer = await read(number);
    if (!sent) return answer;
    if (phase === "open") return { ...answer, state: "open", merged: false, readiness: "clean" };
    if (phase === "foreign") return { ...answer, headSha: deliveredHead, mergedSha: deliveredHead };
    return {
      ...answer,
      headSha: approved.head,
      mergedSha: phase === "source-only" ? undefined : endpoint,
    };
  });
  vi.spyOn(home.forge, "defaultBranch").mockImplementation(async () => {
    if (sent && phase === "matching" && fail && ++preparationReads === failAt)
      throw new ForgeError("transient", "The default branch could not be read for receipts");
    return branch();
  });
  home.host.report([passed("build")]);
  home.host.ready("clean");
  await home.pass();
  if (entry === "delayed") {
    phase = "matching";
    await home.pass();
  }
  expect(preparationReads).toBe(failAt);
  expect(endpoint).toBeTypeOf("string");
  expect(home.open().unconfirmed?.result).toMatchObject({
    head: approved.head,
    sha: endpoint,
    members: approved.members,
  });
  expect(home.open().unconfirmed?.result?.squash).toBe(way === "squash" ? true : undefined);
  expect(home.record().receipts).toEqual([]);
  expect(home.heard.settled).toEqual([]);
  expect(home.host.pulls.get(supersededNumber)?.state).toBe("open");
  expect(home.host.branches.has(approved.branch)).toBe(true);
  fail = false;
  phase = "open";
  await home.restart();
  expect(home.host.merges).toHaveLength(1);
  expect(home.record().receipts).toEqual([]);
  expect(home.host.pulls.get(supersededNumber)?.state).toBe("open");
  phase = "source-only";
  await home.pass();
  expect(home.record().receipts).toEqual([
    expect.objectContaining({ taskId: approvedChange.taskId, sha: endpoint }),
  ]);
  expect(home.heard.creditMerged).toEqual([endpoint]);
  expect(home.heard.settled).toEqual([[approvedChange.taskId]]);
  expect(home.host.pulls.get(supersededNumber)?.state).toBe("closed");
  expect(home.host.branches.has(approved.branch)).toBe(false);
  await home.pass();
  expect(home.host.merges).toHaveLength(1);
  expect(home.heard.settled).toEqual([[approvedChange.taskId]]);
});

// Intent: the approved receipt boundary forbids repairing work whose delivery is already saved,
// including actions queued before delivery and records saved with older repair affordances.
it.each(
  ([false, true] as const).flatMap((olderAffordance) =>
    (["held-retry", "held-send-back", "held-passed", "running-retry"] as const).map((entry) => ({
      entry,
      olderAffordance,
    })),
  ),
)(
  "rejects $entry after delivery preparation fails (older affordance: $olderAffordance)",
  async ({ entry, olderAffordance }) => {
    const home = setup({ rebase: true, merge: false, squash: false });
    await home.approve({ ...approvedChange, number: supersededNumber });
    await home.pass();
    const approved = home.open();
    home.host.pulls.set(supersededNumber, {
      ...approvedChange,
      number: supersededNumber,
      state: "open",
      merged: false,
      readiness: "clean",
    });
    home.host.ready("clean");
    if (entry === "running-retry") {
      home.host.noVersion = true;
      home.host.unconfirmNext = { task: "31/merge-1" };
      home.host.report([passed("build")]);
      await home.pass();
      await home.pass();
      expect(home.open()).toMatchObject({ unconfirmed: { pending: expect.any(Number) } });
    } else {
      home.host.report([failed("build")]);
      await home.pass();
      expect(home.open().hold?.reason).toBe("checks");
    }
    const previous = structuredClone(home.open());
    const sends = home.host.merges.length;
    const pushes = home.heard.pushes.length;
    const settlements = structuredClone(home.heard.settled);
    const number = approved.number;
    if (number === undefined) throw new Error("The batch request was not opened");
    const endpoint = home.host.land(number, "rebase");
    const branch = home.forge.defaultBranch.bind(home.forge);
    let fail = true;
    let failedPreparation = false;
    vi.spyOn(home.forge, "defaultBranch").mockImplementation(async () => {
      if (fail && home.record().open?.unconfirmed?.result) {
        failedPreparation = true;
        throw new ForgeError("transient", "Receipt preparation could not read the default branch");
      }
      return branch();
    });
    const close = vi.spyOn(home.forge, "close");
    const remove = vi.spyOn(home.forge, "deleteBranch");
    await home.pass();
    const saved = structuredClone(home.open());
    expect(failedPreparation).toBe(true);
    const sent = saved.unconfirmed;
    if (!sent?.result) throw new Error("The matching delivery was not saved before preparation");
    expect(sent.result).toMatchObject({
      head: approved.head,
      sha: endpoint,
      members: approved.members,
    });
    expect(home.record().receipts).toEqual([]);
    if (olderAffordance)
      home.repos.recordBatch(REPO, {
        ...home.record(),
        open: {
          ...saved,
          hold: previous.hold,
          unconfirmed: { ...sent, pending: previous.unconfirmed?.pending },
        },
      });
    const read = home.forge.pull?.bind(home.forge);
    if (!read) throw new Error("Missing request reader");
    let stale = true;
    vi.spyOn(home.forge, "pull").mockImplementation(async (number) => {
      const pull = await read(number);
      return stale && number === approved.number
        ? { ...pull, state: "open", merged: false, mergedSha: undefined, readiness: "clean" }
        : pull;
    });
    fail = false;
    await home.restart();
    const refused =
      entry === "held-passed"
        ? await home.batches.declarePassed(REPO, approved.head)
        : await home.batches.answer(
            REPO,
            entry === "held-send-back"
              ? {
                  action: "send-back",
                  head: approved.head,
                  changes: [{ taskId: approvedChange.taskId, reason: "The old build failed" }],
                }
              : { action: "try-again", head: approved.head },
          );
    await home.pass();
    expect(close).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(home.heard.pushes).toHaveLength(pushes);
    expect(home.open()).toMatchObject({
      number: approved.number,
      branch: approved.branch,
      head: approved.head,
    });
    expect(home.open().unconfirmed?.result).toEqual(sent.result);
    expect(home.open().passed).toBeUndefined();
    expect(refused).toBeTypeOf("string");
    expect(saved.hold).toBeUndefined();
    expect(saved.unconfirmed?.pending).toBeUndefined();
    expect(mergeWait(saved)).toBeUndefined();
    expect(mergeWait(home.open())).toBeUndefined();
    expect(home.record().receipts).toEqual([]);
    expect(home.heard.settled).toEqual(settlements);
    expect(home.host.pulls.get(supersededNumber)?.state).toBe("open");
    expect(home.host.branches.has(approved.branch)).toBe(true);
    expect(home.host.merges).toHaveLength(sends);
    stale = false;
    if (olderAffordance) {
      fail = true;
      failedPreparation = false;
      await home.pass();
      expect(failedPreparation).toBe(true);
      expect(home.open().hold).toBeUndefined();
      expect(home.open().passed).toBeUndefined();
      expect(home.open().unconfirmed?.pending).toBeUndefined();
      expect(close).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
      expect(home.record().receipts).toEqual([]);
      expect(home.heard.settled).toEqual(settlements);
      fail = false;
    }
    await home.pass();
    expect(home.record().receipts).toEqual([
      expect.objectContaining({ taskId: approvedChange.taskId, sha: endpoint }),
    ]);
    expect(home.heard.creditMerged).toEqual([endpoint]);
    expect(home.heard.settled).toEqual([...settlements, [approvedChange.taskId]]);
    expect(home.host.pulls.get(supersededNumber)?.state).toBe("closed");
    expect(home.host.branches.has(approved.branch)).toBe(false);
    await home.pass();
    expect(home.host.merges).toHaveLength(sends);
    expect(home.heard.settled).toEqual([...settlements, [approvedChange.taskId]]);
  },
);
