import { type DomNode, ELEMENT_TYPES, NON_COPY, textOf } from "@shared/cardHeadings";
import { type Said, type SaidPart, said, saidMark, saidPart } from "@shared/i18n/said";
import { isAnswerPart, type PlanNeed, type PlanPart, type PlanTagWait } from "@shared/planParts";
import type { RequiredAction } from "@shared/requiredActions";
import { effectiveTaskPolicies } from "@shared/taskPolicies";
import { parseDocument } from "htmlparser2";
import type { TaskRecord } from "../storage/taskRecords";
import {
  CAREFUL_TICKS_NAME,
  drawsCarefulTicks,
  needWaitsForMerge,
  partRepoId,
} from "../tasks/planChain";
import { TaskGraph } from "../tasks/taskGraph";
import { TaskService } from "../tasks/taskService";
import { escapeCardText } from "./cardText";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";

/**
 * When each part and step of a plan starts, drawn by the host as a chart in
 * a plan card's body from what the card declares (docs/task-graph.md, "An
 * approved plan's chain"; design skill ResponseCard, "When each part
 * starts"); `placePlanStrips` puts it after the plan's own words and
 * questions. A part starts when the graph's
 * ready query would start what start_plan files for it: every wait holds
 * until its work is done, which for change work is its merge, except that on
 * batched pull requests an approved need in the same project starts it at
 * that approval, once that need's own chain carries every other approved
 * need (`TaskGraph.approvedBase`). A part's or step's outside event
 * (`waits_for`) is one more wait, read in its `why` words, and so is its tag
 * wait (`moment` tag), after which no approval starts the part. A step's card shows
 * once every task it waits on is done and its event came (`captainActionReady`). Each line is a saved fact
 * (`saidMark`), so the Mac and the phone word it in their own language. A
 * plan whose every part and step starts at the captain's approval gets its
 * rows as a plain list instead of the chart (`rowList`). A card that declares
 * no parts gets no strip: the empty string.
 *
 * On every card with a part that ships a change, one included, each such
 * part's row also carries its careful review tick, one checkbox named `careful` whose value
 * is the part's id, so careful review is asked apart from every question's
 * options and beside the condition that builds the part (INF-7994, the
 * captain's "careful review vs not is an orthogonal choice"), and a plan of
 * one part can still be built carefully (INF-9056). An answer part's row
 * says it finds the answer and changes nothing, and takes no tick, since an
 * answer ships nothing to review (#401). A part whose planner gave a
 * `review` reason arrives ticked and marked recommended, its reason under
 * it. The ticks form one question whose prompt is the hidden group label;
 * `carefulFromAnswers` reads its answer, and a tick on a part the answers
 * leave out files nothing.
 */
export function planPartsStrip(
  { tasks, repos }: Pick<CrewSupervisorOptions, "tasks" | "repos">,
  planId: string,
  input: { body?: string; planParts?: PlanPart[]; requiredActions?: RequiredAction[] },
): string {
  const parts = input.planParts ?? [];
  if (!parts.length) return "";
  const planRepo = tasks.get(planId)?.repoId ?? undefined;
  const steps = new Map((input.requiredActions ?? []).map((step) => [step.id, step]));
  const byId = new Map(parts.map((part) => [part.id, part]));
  const labels = choiceLabels(input.body ?? "");
  const ticks = drawsCarefulTicks(parts);
  const line = (fact: Said, attributes = "") => saidMark(fact, "p", attributes);
  const repoOf = (part: PlanPart) => partRepoId(repos, part, planRepo);
  // Each row is numbered, so a part names another by its number.
  const named = (id: string) => ({ part: String([...byId.keys()].indexOf(id) + 1) });
  const policiesOf = (part: PlanPart) => {
    if (isAnswerPart(part)) return null;
    const repoId = repoOf(part);
    return effectiveTaskPolicies(
      { kind: "work", status: "open", shape: {} },
      repoId ? repos.get(repoId) : undefined,
    );
  };
  // What clears a wait on an existing task, read as the graph reads it.
  const taskDone = (ref: string): { said: SaidPart; change?: TaskRecord } => {
    const task = tasks.resolve(ref) as TaskRecord;
    if (task.delivery?.captainAction)
      return { said: saidPart("planNeedStepDone", { title: task.title }) };
    const words = { key: task.key || ref, title: task.title };
    if (!tasks.policiesOf(task)) return { said: saidPart("planNeedTaskDone", words) };
    return { said: saidPart("planNeedTaskMerged", words), change: task };
  };
  // The work a need starts its part at the approval of on batched pull
  // requests: a part or an existing task whose merge the captain approves,
  // in the part's own project, unless the need waits for its merge.
  const approvalOf = (need: PlanNeed, from: PlanPart): Approval | undefined => {
    if (steps.has(need.on)) return undefined;
    const other = byId.get(need.on);
    if (other)
      return policiesOf(other) && !needWaitsForMerge(need, repoOf(other), repoOf(from))
        ? { key: `part:${other.id}`, part: other }
        : undefined;
    const task = tasks.resolve(need.on) as TaskRecord;
    return !task.delivery?.captainAction &&
      tasks.policiesOf(task) &&
      !needWaitsForMerge(need, task.repoId ?? undefined, repoOf(from))
      ? { key: `task:${task.id}`, task }
      : undefined;
  };
  // Whether work started at `from`'s approval carries `to`'s: a part is built
  // on the approved work it needs, and an existing task on the unmerged,
  // approved work its record names, as `TaskGraph.carriedBy` walks it.
  const carries = (from: Approval, to: string, seen = new Set<string>()): boolean => {
    if (seen.has(from.key)) return false;
    seen.add(from.key);
    if (from.part)
      return from.part.needs.some((need) => {
        const under = approvalOf(need, from.part as PlanPart);
        return under !== undefined && (under.key === to || carries(under, to, seen));
      });
    const under = from.task ? tasks.graph.unmergedBuiltOn(from.task)?.task : undefined;
    if (!under || tasks.isClosed(under) || !TaskGraph.approvedToMerge(under)) return false;
    const next = { key: `task:${under.id}`, task: under };
    return next.key === to || carries(next, to, seen);
  };
  const list = (none: Said, one: (need: SaidPart) => Said, all: Said, needs: SaidPart[]): string =>
    needs.length === 0
      ? line(none)
      : needs.length === 1
        ? line(one(needs[0] as SaidPart))
        : `${line(all)}<ul>${needs.map((need) => `<li>${saidMark(need as Said)}</li>`).join("")}</ul>`;

  // The chart's rows: each part and step, and each outside wait (an event, or a
  // task outside the plan) as a row of its own that the part's line leaves from.
  const rows = new Map<string, ChartRow>();
  const outside = (key: string, label: string, at: number): Wait => {
    if (!rows.has(key))
      rows.set(key, { key, number: "", label, lines: "", start: at, waits: [], order: rows.size });
    return { from: key, at };
  };
  const partKey = (id: string) => `part:${id}`;
  const stepKey = (id: string) => `step:${id}`;
  const placing = new Set<string>();
  // Where a part's or step's bar starts, once what it waits on is placed.
  const place = (key: string): ChartRow => {
    const known = rows.get(key);
    if (known) return known;
    placing.add(key);
    const row = key.startsWith("part:")
      ? partRow(byId.get(key.slice(5)) as PlanPart)
      : stepRow(steps.get(key.slice(5)) as RequiredAction);
    placing.delete(key);
    rows.set(key, row);
    return row;
  };
  // A wait on a part or step the chart draws: its line leaves where that work
  // clears it, the bar's end, or its tick for an approval.
  const after = (key: string, approved = false): Wait | undefined => {
    if (placing.has(key)) return undefined;
    const from = place(key);
    if (approved) from.tick = true;
    return { from: key, at: from.start + (approved ? APPROVED_AT : 1) };
  };
  const startOf = (waits: Wait[]) => Math.max(0, ...waits.map((wait) => wait.at));

  // startPlan files a part's or step's tag wait as the side-effect tag moment, which holds it
  // after its other waits until a tag holds their merged work: one more wait, drawn as an
  // event's, on one row for every part and step that waits for a tag of the same expression.
  function tagWait(wait: PlanTagWait, needs: SaidPart[], waits: Wait[]): void {
    const words = tagNeed(wait);
    if (!words) return;
    needs.push(words);
    waits.push(
      outside(
        `tag:${wait.moment_tag ?? ""}`,
        saidMark(words as Said),
        startOf(waits) + EVENT_AFTER,
      ),
    );
  }

  function partRow(part: PlanPart): ChartRow {
    const at = parts.indexOf(part);
    // A part that waits for a tag is a side-effect task, so no approval starts it.
    const batched = part.moment !== "tag" && policiesOf(part)?.delivery.value === "queue-pr";
    const approvals: Approval[] = [];
    const waits: Wait[] = [];
    // Each wait drawn at an approval, with where it clears once merged instead.
    const atApproval: { wait: Wait; merged: number }[] = [];
    // An existing task's outside row, drawn once where its wait clears is known.
    const tasksOutside: { ref: string; approved: string; merged: string; wait: Wait }[] = [];
    const waitOn = (wait: Wait | undefined) => {
      if (wait) waits.push(wait);
    };
    const needs = part.needs.map((need): SaidPart => {
      const step = steps.get(need.on);
      if (step) {
        waitOn(after(stepKey(step.id)));
        return saidPart("planNeedStepDone", { title: step.title });
      }
      const other = byId.get(need.on);
      if (other) {
        if (!policiesOf(other)) {
          waitOn(after(partKey(other.id)));
          return saidPart("planNeedPartDone", named(other.id));
        }
        const approval = batched ? approvalOf(need, part) : undefined;
        const wait = after(partKey(other.id), approval !== undefined);
        waitOn(wait);
        if (!approval)
          return need.moment === "merged" && need.why
            ? saidPart("planNeedPartMergedFor", { ...named(other.id), why: need.why })
            : saidPart("planNeedPartMerged", named(other.id));
        approvals.push(approval);
        if (wait) atApproval.push({ wait, merged: wait.at - APPROVED_AT + 1 });
        return saidPart("planNeedPartApproved", named(other.id));
      }
      const { said: done, change } = taskDone(need.on);
      // The graph clears a finished task's wait before it files the part.
      const cleared = TaskService.blockerCleared(tasks.resolve(need.on) as TaskRecord);
      const approval = change && batched && !cleared ? approvalOf(need, part) : undefined;
      const words =
        change && approval
          ? saidPart("planNeedTaskApproved", { key: change.key || need.on, title: change.title })
          : change && need.moment === "merged" && need.why
            ? saidPart("planNeedTaskMergedFor", {
                key: change.key || need.on,
                title: change.title,
                why: need.why,
              })
            : done;
      const wait = { from: "", at: cleared ? 0 : approval ? APPROVED_AT : 1 };
      waits.push(wait);
      tasksOutside.push({
        ref: need.on,
        approved: saidMark(words as Said),
        merged: saidMark(done as Said),
        wait,
      });
      if (approval) {
        approvals.push(approval);
        atApproval.push({ wait, merged: 1 });
      }
      return words;
    });
    // The graph starts a part at one approval only, the one whose chain
    // carries the rest; with none such, all but one must merge first, so
    // the bar starts where the earliest such one is approved with every
    // other merged.
    const carried = approvals.some((base) =>
      approvals.every((other) => other.key === base.key || carries(base, other.key)),
    );
    if (approvals.length > 1 && !carried) {
      const startWith = (kept: (typeof atApproval)[number]) =>
        Math.max(kept.wait.at, ...atApproval.map((one) => (one === kept ? 0 : one.merged)));
      const kept = atApproval.reduce((best, one) =>
        startWith(one) < startWith(best) ? one : best,
      );
      for (const one of atApproval) if (one !== kept) one.wait.at = one.merged;
    }
    for (const task of tasksOutside) {
      const merged = task.wait.at !== APPROVED_AT;
      const words = merged ? task.merged : task.approved;
      const drawn = outside(
        `task:${task.ref}:${merged ? "merged" : "approved"}`,
        words,
        task.wait.at,
      );
      task.wait.from = drawn.from;
    }
    // startPlan files such a part held until its event comes, whatever its needs.
    if (part.waits_for) {
      needs.push(saidPart("planNeedEvent", { event: part.waits_for.why }));
      waits.push(
        outside(
          `event:${part.id}`,
          escapeCardText(part.waits_for.why),
          startOf(waits) + EVENT_AFTER,
        ),
      );
    }
    tagWait(part, needs, waits);
    const starts = list(
      said("planPartStartsAtApproval"),
      (need) => said("planPartStartsAfter", { need }),
      said(
        approvals.length > 1 && !carried
          ? "planPartStartsAfterAllButOne"
          : "planPartStartsAfterAll",
      ),
      needs,
    );
    const onlyIf = onlyIfLine(part.when);
    const plans =
      part.kind === "plan"
        ? line(said("planPartPlansFirst"))
        : isAnswerPart(part)
          ? line(said("planPartAnswers"))
          : "";
    return {
      key: partKey(part.id),
      id: part.id,
      number: String(at + 1),
      label: `<strong>${escapeCardText(part.title)}</strong>`,
      lines: `${starts}${onlyIf}${plans}${ticks && !isAnswerPart(part) ? carefulTick(part, String(at + 1)) : ""}`,
      start: startOf(waits),
      waits,
      order: PLAN_ROWS + at,
      ...(part.when ? { onlyIf: true } : {}),
    };
  }

  const onlyIfLine = (when: PlanPart["when"] | RequiredAction["when"]) => onlyIf(when, labels);

  function stepRow(step: RequiredAction): ChartRow {
    const waits: Wait[] = [];
    const needs = step.prerequisites.map((ref): SaidPart => {
      const part = byId.get(ref);
      if (part) {
        const wait = after(partKey(part.id));
        if (wait) waits.push(wait);
        return policiesOf(part)
          ? saidPart("planNeedPartMerged", named(part.id))
          : saidPart("planNeedPartDone", named(part.id));
      }
      const words = taskDone(ref).said;
      const cleared = TaskService.blockerCleared(tasks.resolve(ref) as TaskRecord);
      // The key a part's wait on the same task's merge draws, so both share its row.
      waits.push(outside(`task:${ref}:merged`, saidMark(words as Said), cleared ? 0 : 1));
      return words;
    });
    // startPlan holds such a step's card until its event comes, as it holds a part's start.
    if (step.waits_for) {
      needs.push(saidPart("planNeedEvent", { event: step.waits_for.why }));
      waits.push(
        outside(
          `event:${stepKey(step.id)}`,
          escapeCardText(step.waits_for.why),
          startOf(waits) + EVENT_AFTER,
        ),
      );
    }
    tagWait(step, needs, waits);
    return {
      key: stepKey(step.id),
      id: step.id,
      number: saidMark(said("planStepYou")),
      label: `<strong>${escapeCardText(step.title)}</strong>`,
      lines: `${list(
        said("planStepAsksAtApproval"),
        (need) => said("planStepAsksAfter", { need }),
        said("planStepAsksAfterAll"),
        needs,
      )}${onlyIfLine(step.when)}`,
      start: startOf(waits),
      waits,
      order: PLAN_ROWS + parts.length + [...steps.keys()].indexOf(step.id),
      step: true,
      ...(step.when ? { onlyIf: true } : {}),
    };
  }

  for (const part of parts) place(partKey(part.id));
  for (const step of steps.values()) place(stepKey(step.id));
  const placed = [...rows.values()];
  const drawn = placed.some((row) => row.start > 0) ? chart(placed) : rowList(placed);
  const shown = ticks
    ? // i18n-exempt: element attributes; the words inside come from the catalog
      `${saidMark(said("planPartsCareful"), "span", `id="${CAREFUL_PROMPT_ID}" hidden`)}<div role="group" aria-labelledby="${CAREFUL_PROMPT_ID}">${drawn}</div>`
    : drawn;
  return `<section class="inf-plan-parts" data-inf-plan-parts>${saidMark(said("planPartsLead"), "div", 'class="inf-plan-parts-k"')}${shown}</section>`;
}

/**
 * Where a part's bar starts after a need approved to merge, in bar lengths:
 * partway along the needed part's bar, at its tick. Every bar is one length,
 * since the app knows the order parts start in, never how long one takes.
 */
const APPROVED_AT = 0.6;
/** How far past its part's other waits an outside event's mark sits. */
const EVENT_AFTER = 0.35;
/** Parts and steps sort after the outside waits that start at the same place, which their lines leave from. */
const PLAN_ROWS = 1000;

/** A wait the chart draws as a line: the row it leaves, and where along the chart. */
type Wait = { from: string; at: number };

/** One row of the chart: a part, a step or an outside wait, and where its bar or mark starts. */
type ChartRow = {
  key: string;
  /** The part's or step's declared id; an outside wait has none. */
  id?: string;
  number: string;
  label: string;
  lines: string;
  start: number;
  waits: Wait[];
  order: number;
  step?: boolean;
  onlyIf?: boolean;
  /** Another part starts at this one's approval to merge. */
  tick?: boolean;
};

/**
 * The plan's parts and steps as a chart drawn in markup alone, so the Mac and
 * the phone draw it alike inside the card's body with no script (INF-7986's
 * plan, the captain's pick "A Gantt chart, each part a bar across moments"):
 * each row's words beside a track, a bar where the part or step starts, and
 * each wait a dashed line from where it clears to the bar it starts. A line
 * is drawn row by row, leaving its source's track, passing whole through the
 * rows between and turning into its target's, so no row needs another's
 * height. Positions are percentages of the track on logical sides, so a
 * right-to-left language mirrors it. The track is decoration: every
 * condition stays in the row's words.
 */
function chart(unsorted: ChartRow[]): string {
  const sorted = unsorted.sort((a, b) => a.start - b.start || a.order - b.order);
  const end = Math.max(1, ...sorted.map((row) => row.start + (row.id === undefined ? 0 : 1)));
  const index = new Map(sorted.map((row, at) => [row.key, at]));
  const pct = (place: number) => `${Number(((place / end) * 100).toFixed(2))}%`;
  // Lines leaving one place from different rows step back into their own
  // source, so each reads as its own and none passes the bar it starts.
  const aside = new Map<string, string[]>();
  const offset = (wait: Wait) => {
    const place = wait.at.toFixed(3);
    const from = aside.get(place) ?? [];
    if (!from.includes(wait.from)) from.push(wait.from);
    aside.set(place, from);
    return from.indexOf(wait.from) * -4;
  };
  const tracks = sorted.map(() => [] as string[]);
  sorted.forEach((row, to) => {
    for (const wait of row.waits) {
      const from = index.get(wait.from);
      if (from === undefined || from >= to) continue;
      const source = sorted[from] as ChartRow;
      // An outside wait's line leaves its mark's centre. A bar ends a gap
      // short of the next bar's start; a line leaving its end leaves inside
      // that gap, and never before its source bar's start.
      const px =
        source.id === undefined ? 0 : offset(wait) - (wait.at === source.start + 1 ? 2 : 0);
      const lane =
        source.id === undefined
          ? pct(wait.at)
          : `max(calc(${pct(source.start)} + 2px), calc(${pct(wait.at)} + ${px}px))`;
      const v = (end: string) =>
        `<i class="inf-gantt-v${end}" style="inset-inline-start: ${lane}"></i>`;
      tracks[from]?.push(v(" inf-gantt-from"));
      for (let between = from + 1; between < to; between++) tracks[between]?.push(v(""));
      tracks[to]?.push(v(" inf-gantt-to"));
      // The lane is never past the bar it starts, so this runs forward to it.
      if (row.start > wait.at || px < 0)
        tracks[to]?.push(
          `<i class="inf-gantt-h" style="inset-inline-start: ${lane}; inline-size: calc(${pct(row.start)} - ${lane})"></i>`,
        );
    }
  });
  const items = sorted.map((row, at) => {
    const bar =
      row.id === undefined
        ? `<i class="inf-gantt-mark" style="inset-inline-start: ${pct(row.start)}"></i>`
        : `<i class="inf-gantt-bar${row.step ? " inf-gantt-step" : ""}${row.onlyIf ? " inf-gantt-if" : ""}" style="inset-inline-start: ${pct(row.start)}; inline-size: calc(${pct(1)} - 3px)"></i>${
            row.tick
              ? `<i class="inf-gantt-tick" style="inset-inline-start: ${pct(row.start + APPROVED_AT)}"></i>`
              : ""
          }`;
    const axis =
      at === 0 ? saidMark(said("planPartsApproveAxis"), "span", 'class="inf-gantt-axis"') : "";
    const track = `<span class="inf-gantt" aria-hidden="true">${axis}${(tracks[at] ?? []).join("")}${bar}</span>`;
    if (row.id === undefined)
      return `<li data-inf-plan-outside><span class="inf-plan-part-n"></span><div class="inf-plan-part-out">${row.label}</div>${track}</li>`;
    return rowItem(row, track);
  });
  // The key names only the marks this chart draws (INF-7986's plan: the
  // chart's legend words in every language), each beside a small copy of it.
  const key = [
    [sorted.some((row) => row.waits.length), "inf-gantt-key-wait", "planPartsKeyWait"],
    [sorted.some((row) => row.tick), "inf-gantt-key-tick", "planPartsKeyTick"],
    [sorted.some((row) => row.onlyIf), "inf-gantt-key-if", "planPartsKeyIf"],
    [sorted.some((row) => row.id === undefined), "inf-gantt-key-outside", "planPartsKeyOutside"],
  ] as const;
  const shown = key
    .filter(([drawn]) => drawn)
    .map(
      ([, mark, words]) =>
        `<span><i class="${mark}" aria-hidden="true"></i>${saidMark(said(words))}</span>`,
    )
    .join("");
  const legend = shown ? `<p class="inf-gantt-key">${shown}</p>` : "";
  return `<ol class="inf-gantt-rows">${items.join("")}</ol>${legend}${saidMark(said("planPartsBarsNote"), "p", 'class="inf-gantt-note"')}`;
}

/**
 * The plan's parts and steps as a plain numbered list, for a plan whose every
 * part and step starts when the captain approves it: there every bar would
 * start at the same place, so the chart says nothing the rows' words do not.
 * An outside wait's row goes with the chart: only a task already done clears
 * that soon, and the waiting part's own words name it.
 */
function rowList(rows: ChartRow[]): string {
  const items = rows
    .filter((row) => row.id !== undefined)
    .sort((a, b) => a.order - b.order)
    .map((row) => rowItem(row, ""));
  return `<ol>${items.join("")}</ol>`;
}

/** A part's or step's `when`, in the words of the options it names. */
function onlyIf(
  when: PlanPart["when"] | RequiredAction["when"],
  labels: Map<string, string>,
): string {
  if (!when) return "";
  return saidMark(
    said("planPartOnlyIf", {
      choice: when.values
        .map((value) => labels.get(`${when.question}\u0000${value}`) ?? value)
        .join(" / "),
    }),
    "p",
    "data-inf-plan-only-if",
  );
}

/** A part's or step's row: its number, its words, and the chart's track beside them when drawn. */
function rowItem(row: ChartRow, track: string): string {
  return `<li data-inf-plan-part="${escapeCardText(row.id ?? "")}"${row.step ? " data-inf-plan-step" : ""}><span class="inf-plan-part-n">${row.number}</span><div>${row.label}${row.lines}</div>${track}</li>`;
}

/**
 * A plan card's body as the host shows it (INF-7986's plan): the author's
 * words and questions, then when each part and step starts, then on a card
 * that merges nothing the steps only the captain can do, then the author's
 * folded sections. A card that declares no parts keeps its body as written,
 * unless one of its steps carries a `when`, a `waits_for` or a tag wait: then
 * the host draws the steps itself, so the captain reads each condition and
 * wait before approving, in the words the chart's step row uses.
 */
export function planCardBody(
  options: Pick<CrewSupervisorOptions, "tasks" | "repos">,
  planId: string,
  input: { body: string; planParts?: PlanPart[]; requiredActions?: RequiredAction[] },
  merges: boolean,
): string {
  const declared = input.requiredActions ?? [];
  if (!input.planParts?.length)
    return merges || !declared.some((step) => step.when || step.waits_for || step.moment)
      ? input.body
      : placePlanStrips(input.body, planStepsPanel(declared, input.body, true));
  const parts = planPartsStrip(options, planId, input);
  const steps = merges ? "" : planStepsPanel(declared, input.body);
  return placePlanStrips(input.body, `${parts}${steps}`);
}

/**
 * Where the host puts a plan card's own strips in the author's body: after
 * the plan's words and questions, before the trailing run of top-level
 * folded sections that ends the body (whitespace and comments between them
 * skipped), or at the end when the body ends in anything else, so the
 * captain reads what the plan is before what its approval starts (INF-7986's
 * plan, the captain's pick "After the plan's questions, before its folded
 * sections"). It reads only where elements sit and splices the author's own
 * text, never writing it out again.
 */
export function placePlanStrips(body: string, strips: string): string {
  if (!strips) return body;
  const document = parseDocument(body, { withStartIndices: true });
  let at = body.length;
  for (const node of [...document.children].reverse()) {
    if (node.type === "comment" || (node.type === "text" && !node.data.trim())) continue;
    if (node.type === "tag" && node.name.toLowerCase() === "details") {
      at = node.startIndex ?? at;
      continue;
    }
    break;
  }
  return `${body.slice(0, at)}${strips}${body.slice(at)}`;
}

/**
 * A plan card's steps only the captain can do, drawn by the host beside when
 * each part starts rather than at the top of the body (INF-7986's plan, the
 * captain's pick "Move it down beside the list, after your questions"): the
 * lead and lines the Mac's and the phone's after-merge strip draw, which skip
 * their own lead for a body holding this one (`data-inf-plan-steps`). A
 * step's `when` reads in the words of the body's options it names. With
 * `events`, on a card with no parts and so no chart, a step's outside event
 * (`waits_for`) and tag wait read here as its chart row would read them.
 */
export function planStepsPanel(
  steps: readonly RequiredAction[],
  body = "",
  events = false,
): string {
  if (!steps.length) return "";
  const labels = choiceLabels(body);
  const items = steps
    .map(
      (step) =>
        `<li><span>${escapeCardText(`${step.title} · ${step.target}`)}</span><p>${escapeCardText(step.consequence)}</p>${step.whyOnlyYou ? saidMark(said("cardWhyOnlyYou", { reason: step.whyOnlyYou }), "p") : ""}${events ? stepWaitsLine(step) : ""}${onlyIf(step.when, labels)}</li>`,
    )
    .join("");
  return `<section class="inf-plan-steps" data-inf-plan-steps>${saidMark(said("cardCaptainStepsLead"), "p", 'class="inf-plan-steps-k"')}<ul>${items}</ul></section>`;
}

/** A part's or step's tag wait in the words its row names it, or undefined when it waits for none. */
function tagNeed(wait: PlanTagWait): SaidPart | undefined {
  if (wait.moment !== "tag") return undefined;
  return wait.moment_tag
    ? saidPart("planNeedTagMatching", { expression: wait.moment_tag })
    : saidPart("planNeedTag");
}

/** A step's outside event and tag wait on a card with no chart, as its chart row would read them. */
function stepWaitsLine(step: RequiredAction): string {
  const needs = [
    ...(step.waits_for ? [saidPart("planNeedEvent", { event: step.waits_for.why })] : []),
    ...[tagNeed(step)].filter((need): need is SaidPart => need !== undefined),
  ];
  const [one] = needs;
  if (!one) return "";
  return needs.length === 1
    ? saidMark(said("planStepAsksAfter", { need: one }), "p")
    : `${saidMark(said("planStepAsksAfterAll"), "p")}<ul>${needs.map((need) => `<li>${saidMark(need as Said)}</li>`).join("")}</ul>`;
}

/** The hidden words the ticks' group is labelled by: the question's prompt. */
const CAREFUL_PROMPT_ID = "inf-plan-careful-prompt";

function carefulTick(part: PlanPart, number: string): string {
  const recommended = part.review ? " checked data-inf-recommended" : "";
  const why = part.review
    ? `<p class="inf-plan-careful-why">${escapeCardText(part.review)}</p>`
    : "";
  return `<label class="inf-plan-careful"><input type="checkbox" name="${CAREFUL_TICKS_NAME}" value="${escapeCardText(part.id)}"${recommended}> ${saidMark(said("planPartCareful", { part: number }))}</label>${why}`;
}

/**
 * Why a plan card's own words ask careful review where the app now asks it
 * itself (INF-7994): a part declaring `when.careful`, which offers careful
 * review as one more option of its question, or on a card that declares
 * parts, a part or step whose `when` names the ticks' answer where the card
 * draws them (`drawsCarefulTicks`), a body control named as the app's ticks,
 * or a checkbox question, not one a part's or step's `when` names, whose
 * options are part ids. Undefined when none.
 */
export function carefulAskRefusal(
  parts: readonly PlanPart[],
  body: string,
  steps: readonly RequiredAction[] = [],
): string | undefined {
  const offered = parts.find((part) => part.when?.careful?.length);
  if (offered)
    // i18n-exempt: a refusal served to the model that declares the chain, never shown to a person
    return `part ${offered.id} declares when.careful, which offers careful review as an option of its question. Careful review is never an option of another question: drop when.careful and the careful option, and give the part a review reason if you recommend a careful review of it. The app draws a careful review tick on each change part's row.`;
  if (!parts.length) return undefined;
  const gate = drawsCarefulTicks(parts)
    ? [...parts, ...steps].find((one) => one.when?.question === CAREFUL_TICKS_NAME)
    : undefined;
  if (gate)
    // i18n-exempt: a refusal served to the model that declares the chain, never shown to a person
    return `${parts.includes(gate as PlanPart) ? "part" : "step"} ${gate.id}'s when names ${CAREFUL_TICKS_NAME}, the answer of the app's careful review ticks, so a careful review tick would decide whether it is filed. Name the question that chooses the approach instead.`;
  const ids = new Set(parts.map((part) => part.id));
  const gating = new Set(
    [...parts, ...steps].flatMap((one) => (one.when ? [one.when.question] : [])),
  );
  const boxes = new Map<string, string[]>();
  const walk = (nodes: DomNode[]): void => {
    for (const node of nodes as LabelNode[]) {
      if (!ELEMENT_TYPES.has(node.type)) continue;
      const attrs = node.attribs ?? {};
      const tag = node.name?.toLowerCase() ?? "";
      if (["input", "select", "textarea"].includes(tag) && attrs.name === CAREFUL_TICKS_NAME)
        boxes.set(CAREFUL_TICKS_NAME, [""]);
      if (tag === "input" && attrs.type?.toLowerCase() === "checkbox" && attrs.name)
        if (!("data-inf-write-in" in attrs))
          boxes.set(attrs.name, [...(boxes.get(attrs.name) ?? []), attrs.value ?? "on"]);
      walk(node.children ?? []);
    }
  };
  walk(parseDocument(body, { decodeEntities: true }).children as unknown as DomNode[]);
  const list = [...boxes].find(
    ([name, values]) =>
      name === CAREFUL_TICKS_NAME ||
      (!gating.has(name) && values.length > 0 && values.every((value) => ids.has(value))),
  );
  return list
    ? // i18n-exempt: a refusal served to the model that declares the chain, never shown to a person
      `the body asks careful review in its own question ${list[0]}. The app draws a careful review tick on each change part's row, a lone part's too, and none on an answer part's: drop that question, and give each change part you recommend a careful review of a review reason.`
    : undefined;
}

/** Work a part may start at the approval of, keyed by kind and id. */
type Approval = { key: string; part?: PlanPart; task?: TaskRecord };

type LabelNode = DomNode & { attribs?: Record<string, string>; parent?: LabelNode | null };

/**
 * Each choice option's words in a body, by its control name and value: the
 * label it sits in or that names its id, or a select option's own words, so
 * a part's condition reads as the captain's option rather than its value.
 */
function choiceLabels(body: string): Map<string, string> {
  const document = parseDocument(body, { decodeEntities: true });
  const words = (node: DomNode) => textOf(node).replace(/\s+/g, " ").trim();
  const byFor = new Map<string, string>();
  const inputs: { node: LabelNode; label?: string }[] = [];
  const out = new Map<string, string>();
  const walk = (nodes: DomNode[], label: string | undefined): void => {
    for (const node of nodes as LabelNode[]) {
      if (!ELEMENT_TYPES.has(node.type)) continue;
      const tag = node.name?.toLowerCase() ?? "";
      if (NON_COPY.has(tag)) continue;
      const attrs = node.attribs ?? {};
      if (tag === "label") {
        const text = words(node);
        if (attrs.for) byFor.set(attrs.for, text);
        walk(node.children ?? [], text);
        continue;
      }
      if (tag === "input" && attrs.name) inputs.push({ node, ...(label ? { label } : {}) });
      if (tag === "select" && attrs.name)
        for (const option of node.children ?? []) {
          const opt = option as LabelNode;
          if (opt.name?.toLowerCase() !== "option") continue;
          const text = words(opt);
          out.set(`${attrs.name}\u0000${opt.attribs?.value ?? text}`, text);
        }
      walk(node.children ?? [], label);
    }
  };
  walk(document.children as unknown as DomNode[], undefined);
  for (const { node, label } of inputs) {
    const attrs = node.attribs ?? {};
    const text = label ?? (attrs.id ? byFor.get(attrs.id) : undefined);
    if (text) out.set(`${attrs.name}\u0000${attrs.value ?? "on"}`, text);
  }
  return out;
}
