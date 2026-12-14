import {
  type BatchAnswer,
  type BatchesRepoView,
  type BatchesView,
  type BatchRepairSet,
  batchHoldFactsOf,
  batchHoldState,
  batchRepairOf,
  crewHolds,
  type OpenBatch,
  repairRefusalsOf,
} from "@shared/batches";
import { changeNumberLabel, forgePlace } from "@shared/forge";
import { formatTime } from "@shared/i18n/format";
import type { RepoView } from "@shared/repos";
import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import { useShellStore } from "../app/store";
import { useBoardRows } from "../character/crew/useCrewBoard";
import { Button, Input } from "../design";
import { openTask } from "../plugins/point/openTask";
import { appReadExecutor } from "../plugins/reads/appExecutor";
import { BATCH_HOLD_WORDS, BATCH_WAIT_WORDS, type BatchFixRunPhase } from "./projectsWords";
import { SettingError } from "./settingRows";

/**
 * A held batch of the captain's own approved changes under "Where changes
 * go" (docs/forge.md, "A held batch"): who has its next step - its repair,
 * a rule, the captain, no one, or nothing moving it (`batchHoldState`) -
 * with the repair's latest report, since when and why, its pull request,
 * and the by-hand answers - Try again, or Send back the chosen changes,
 * each with the reason its crewmate reads. The answers lead only while
 * nothing moves it or a setting refuses the merge; otherwise they fold
 * under Step in yourself, and the box takes a plain background while the
 * crew has the hold, a warning tint for the captain's step, and danger
 * while nothing moves it.
 * Every control is reached with Tab and pressed with Space or Enter.
 */
export function BatchHoldPanel({
  repo,
  batch,
  fixes,
  repairSet,
}: {
  repo: Pick<RepoView, "id" | "host">;
  batch: OpenBatch & { hold: NonNullable<OpenBatch["hold"]> };
  /** The project's declared fixes (`repairSet.fixes`), which mark a repair fixing it. */
  fixes: readonly string[] | undefined;
  /** The held batch's repair set (`BatchRecord.repairSet`), holding awaits, passed, trial and refusals. */
  repairSet?: BatchRepairSet | undefined;
}) {
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [chosen, setChosen] = useState<string[]>([]);
  const { busy, error, setError, done, send } = useBatchAnswer(repo.id);
  const board = useBoardRows();
  const view = useBatchView(repo.id);
  const hold = batch.hold;
  const declaredFixes = repairSet ? repairSet.fixes.map((fix) => fix.taskId) : fixes;
  const repair = batchRepairOf(batch, declaredFixes);
  const row = repair ? board?.find((task) => task.id === repair.taskId) : undefined;
  // `batches.list` holds the checks reading, the repair's open review and whether a fix
  // joins next; until it is read the record stands in with its checks unread, so nothing
  // reads as stopped before the app knows.
  const listed = view?.open?.head === batch.head ? view.open : null;
  const passed = repairSet?.passed?.head === batch.head ? repairSet.passed : undefined;
  const state = batchHoldState(
    batchHoldFactsOf(
      listed ?? {
        repair: repair ?? null,
        awaitsFix: Boolean(repairSet?.awaits),
        passed: passed !== undefined,
        ...(passed ? { passedChecks: passed.checks } : {}),
        checks: null,
      },
      hold,
      board,
    ),
  );
  const key = row?.key ?? null;
  const trial = repairSet?.fixes.find((fix) => fix.trial)?.trial;
  // A reading not at the held version is the early run's, at its own commit (`Batches.checksReading`).
  const runChecks = listed?.checks && listed.checks.head !== batch.head ? listed.checks : null;
  const trialPhase: BatchFixRunPhase | null = trial
    ? trial.failed
      ? runChecks && runChecks.running > 0
        ? "running-failed"
        : "failed"
      : trial.passed
        ? "passed"
        : "running"
    : null;
  const fixRow = trial ? board?.find((task) => task.id === trial.task) : undefined;
  const checkingFix =
    trial && trialPhase
      ? BATCH_HOLD_WORDS.checkingFix(fixRow?.key ?? trial.members.at(-1)?.title ?? "", trialPhase)
      : null;
  const refusals = repairRefusalsOf(repairSet).map((entry) => {
    const taskRow = board?.find((task) => task.id === entry.taskId);
    const member = batch.members.find((item) => item.taskId === entry.taskId);
    const name = taskRow?.key ?? member?.title ?? entry.taskId;
    return {
      taskId: entry.taskId,
      text:
        entry.kind === "fix"
          ? BATCH_HOLD_WORDS.fixRefused(name, entry.reason)
          : BATCH_HOLD_WORDS.memberRefused(name, entry.reason),
    };
  });
  const who = BATCH_HOLD_WORDS.who(state, key, trialPhase);
  const report =
    row?.outcomeSummary && crewHolds(state) && state !== "passed" ? row.outcomeSummary : null;
  const since = formatTime(hold.at, { hour: "numeric", minute: "2-digit" });
  const summary =
    hold.reason === "checks"
      ? hold.checks.length === 0 && hold.detail
        ? BATCH_HOLD_WORDS.notCarried(since, batch.members.length)
        : BATCH_HOLD_WORDS.checks(since, hold.checks, batch.members.length)
      : hold.reason === "rules"
        ? BATCH_HOLD_WORDS.rules(since)
        : hold.detail
          ? BATCH_HOLD_WORDS.refused(since, hold.detail)
          : BATCH_HOLD_WORDS.noWay(since);
  const answer = async (made: BatchAnswer, words: string) => {
    if (!(await send(made, words))) return;
    setChosen([]);
    setReasons({});
  };
  const sendBack = () => {
    if (chosen.length === 0) {
      setError(BATCH_HOLD_WORDS.needsChange);
      return;
    }
    const changes = chosen.map((taskId) => ({ taskId, reason: (reasons[taskId] ?? "").trim() }));
    if (changes.some((change) => !change.reason)) {
      setError(BATCH_HOLD_WORDS.needsReason);
      return;
    }
    void answer(
      { action: "send-back", head: hold.head, changes },
      BATCH_HOLD_WORDS.sentBack(changes.length),
    );
  };
  const url = batch.url;
  // Try again and Send back lead only while the next step is the captain's here.
  const leads = state === "setting" || state === "none" || state === "stalled";
  const repairCardId =
    state === "approve" || state === "card" ? (row?.waitingCardId ?? null) : null;
  const tryAgain = (primary: boolean) => (
    <Button
      variant={primary ? "primary" : "secondary"}
      size="sm"
      disabled={busy !== null}
      pending={busy === "try-again"}
      onClick={() =>
        void answer({ action: "try-again", head: hold.head }, BATCH_HOLD_WORDS.retried)
      }
    >
      {BATCH_HOLD_WORDS.tryAgain}
    </Button>
  );
  const answers: ReactNode = (
    <>
      <fieldset
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "var(--space-2)",
          margin: 0,
          padding: 0,
          border: "none",
        }}
      >
        <legend style={{ padding: 0, paddingBottom: "var(--space-1)", color: "var(--fg-2)" }}>
          {BATCH_HOLD_WORDS.changes}
        </legend>
        {batch.members.map((member) => {
          const picked = chosen.includes(member.taskId);
          return (
            <div
              key={member.taskId}
              data-batch-member={member.taskId}
              style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}
            >
              <label
                style={{
                  display: "flex",
                  gap: "var(--space-2)",
                  alignItems: "center",
                  color: "var(--fg-1)",
                }}
              >
                <input
                  type="checkbox"
                  checked={picked}
                  onChange={(event) =>
                    setChosen((current) =>
                      event.target.checked
                        ? [...current, member.taskId]
                        : current.filter((taskId) => taskId !== member.taskId),
                    )
                  }
                />
                <span>{member.title}</span>
              </label>
              {picked && (
                <Input
                  aria-label={BATCH_HOLD_WORDS.reason(member.title)}
                  placeholder={BATCH_HOLD_WORDS.reasonPlaceholder}
                  value={reasons[member.taskId] ?? ""}
                  onChange={(event) =>
                    setReasons((current) => ({ ...current, [member.taskId]: event.target.value }))
                  }
                />
              )}
            </div>
          );
        })}
      </fieldset>
      <div>
        <Button
          variant="secondary"
          size="sm"
          disabled={busy !== null}
          pending={busy === "send-back"}
          onClick={sendBack}
        >
          {BATCH_HOLD_WORDS.sendBack}
        </Button>
      </div>
    </>
  );
  return (
    <section
      aria-label={BATCH_HOLD_WORDS.title}
      data-batch-hold={repo.id}
      data-batch-hold-state={state}
      style={panelStyle(
        crewHolds(state)
          ? "var(--bg-2)"
          : state === "none" || state === "stalled"
            ? "var(--danger-dim)"
            : "var(--warn-dim)",
      )}
    >
      <div
        role="status"
        style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}
      >
        <span style={{ fontSize: "var(--text-sm)", fontWeight: 500, color: "var(--fg-1)" }}>
          {BATCH_HOLD_WORDS.heldTitle(state)}
        </span>
        {who && (
          <span data-batch-hold-who style={{ fontSize: "var(--text-sm)", color: "var(--fg-1)" }}>
            {who}
          </span>
        )}
        {checkingFix && <span data-batch-hold-trial={trialPhase}>{checkingFix}</span>}
        {refusals.map((refusal) => (
          <span
            key={refusal.taskId}
            data-batch-hold-refusal={refusal.taskId}
            style={{ fontSize: "var(--text-sm)", color: "var(--danger)" }}
          >
            {refusal.text}
          </span>
        ))}
        {report && <span data-batch-hold-report>{BATCH_HOLD_WORDS.latestReport(report)}</span>}
        <span data-batch-hold-summary>{summary}</span>
      </div>
      <div
        style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap", alignItems: "center" }}
      >
        {leads && tryAgain(true)}
        {repairCardId && (
          <Button
            variant="primary"
            size="sm"
            data-batch-hold-card={repairCardId}
            onClick={() => {
              const shell = useShellStore.getState();
              shell.setView("home");
              shell.focusCard(repairCardId);
            }}
          >
            {state === "approve" ? BATCH_HOLD_WORDS.reviewFix : BATCH_HOLD_WORDS.openCard}
          </Button>
        )}
        {row && key && state !== "setting" && state !== "rule" && state !== "none" && (
          <Button
            variant={
              !repairCardId && (state === "approve" || state === "card") ? "primary" : "secondary"
            }
            size="sm"
            data-batch-hold-task={row.id}
            onClick={() => {
              const shell = useShellStore.getState();
              if (shell.view !== "home") shell.setView("home");
              void openTask({ taskId: row.id }).catch(() => {});
            }}
          >
            {BATCH_HOLD_WORDS.openTask(key)}
          </Button>
        )}
        {url && batch.number !== undefined && (
          <Button
            variant={state === "rule" ? "primary" : "secondary"}
            size="sm"
            onClick={() => void window.infinitary.app.openExternal(url).catch(() => {})}
          >
            {BATCH_HOLD_WORDS.open(changeNumberLabel(repo.host?.kind, batch.number))}
          </Button>
        )}
      </div>
      {leads && (
        <span data-batch-hold-try-again-effect style={{ color: "var(--fg-3)" }}>
          {BATCH_HOLD_WORDS.tryAgainEffect}
        </span>
      )}
      {leads ? (
        answers
      ) : (
        <details data-batch-hold-answers style={foldStyle}>
          <summary style={{ cursor: "pointer", color: "var(--fg-2)", fontSize: "var(--text-sm)" }}>
            {BATCH_HOLD_WORDS.answerYourself}
          </summary>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-2)",
              paddingTop: "var(--space-2)",
            }}
          >
            <span>
              {state === "rule" ? BATCH_HOLD_WORDS.answerRuleNote : BATCH_HOLD_WORDS.answerNote}
            </span>
            <div>{tryAgain(false)}</div>
            {answers}
          </div>
        </details>
      )}
      {done && <div role="status">{done}</div>}
      <SettingError error={error} surface="batch-hold" />
    </section>
  );
}

/** The fold Step in yourself draws its by-hand answers in. */
const foldStyle: CSSProperties = {
  margin: 0,
  padding: "var(--space-2) var(--space-3)",
  border: "1px solid var(--line-1)",
  borderRadius: "var(--radius-m)",
};

/**
 * A batch whose merge the host took and still reads as running, under
 * "Where changes go" (docs/forge.md, "Batches of your own"): since when,
 * its pull request, and Try again, which closes that pull request and
 * combines its changes on a new one. Nothing is sent again until then.
 */
export function BatchWaitPanel({
  repo,
  batch,
  wait,
}: {
  repo: Pick<RepoView, "id" | "host">;
  batch: OpenBatch;
  wait: { head: string; pending: number };
}) {
  const { busy, error, done, send } = useBatchAnswer(repo.id);
  const since = formatTime(wait.pending, { hour: "numeric", minute: "2-digit" });
  const place = repo.host ? forgePlace({ kind: repo.host.kind, host: repo.host.name }) : null;
  const url = batch.url;
  return (
    <section
      aria-label={BATCH_WAIT_WORDS.title}
      data-batch-wait={repo.id}
      style={panelStyle("var(--bg-2)")}
    >
      <div
        role="status"
        style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}
      >
        <span style={{ fontSize: "var(--text-sm)", fontWeight: 500, color: "var(--fg-1)" }}>
          {BATCH_WAIT_WORDS.title}
        </span>
        <span data-batch-wait-summary>{BATCH_WAIT_WORDS.since(since, place)}</span>
      </div>
      <div
        style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap", alignItems: "center" }}
      >
        {url && batch.number !== undefined && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void window.infinitary.app.openExternal(url).catch(() => {})}
          >
            {BATCH_HOLD_WORDS.open(changeNumberLabel(repo.host?.kind, batch.number))}
          </Button>
        )}
        <Button
          variant="secondary"
          size="sm"
          disabled={busy !== null}
          pending={busy === "try-again"}
          onClick={() =>
            void send({ action: "try-again", head: wait.head }, BATCH_HOLD_WORDS.retried)
          }
        >
          {BATCH_HOLD_WORDS.tryAgain}
        </Button>
      </div>
      {done && <div role="status">{done}</div>}
      <SettingError error={error} surface="batch-wait" />
    </section>
  );
}

/** One answer to a project's open batch at a time, with its words once done or its refusal. */
function useBatchAnswer(repoId: string) {
  const [busy, setBusy] = useState<BatchAnswer["action"] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const send = async (made: BatchAnswer, words: string): Promise<boolean> => {
    setBusy(made.action);
    setError(null);
    setDone(null);
    try {
      await window.infinitary.repos.batchAnswer(repoId, made);
      setDone(words);
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      return false;
    } finally {
      setBusy(null);
    }
  };
  return { busy, error, setError, done, send };
}

/** The box a batch's panel under "Where changes go" draws, on its state's background. */
function panelStyle(background: string): CSSProperties {
  return {
    display: "flex",
    flexDirection: "column",
    gap: "var(--space-2)",
    marginBottom: "var(--space-3)",
    padding: "var(--space-3)",
    border: "1px solid var(--line-1)",
    borderRadius: "var(--radius-m)",
    background,
    fontSize: "var(--text-xs)",
    color: "var(--fg-2)",
  };
}

/** A repository's batches as `batches.list` gives them: undefined until read, null when it lists none. */
function useBatchView(repoId: string): BatchesRepoView | null | undefined {
  const [view, setView] = useState<BatchesRepoView | null | undefined>(undefined);
  useEffect(
    () =>
      appReadExecutor().subscribe(
        "batches.list",
        {},
        {
          onValue: (value) =>
            setView((value as BatchesView).repos.find((repo) => repo.repoId === repoId) ?? null),
          onError: () => {},
        },
      ),
    [repoId],
  );
  return view;
}
