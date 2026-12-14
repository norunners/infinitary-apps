import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createReadStream, lstatSync } from "node:fs";
import { PassThrough, pipeline, Readable } from "node:stream";
import { type ForgeKind, forgeOf } from "@shared/forge";
import { CHANGE_REQUEST_HOSTS, changeHostOf, changeRequestKind } from "@shared/forgeKinds";
import { softHoldWords } from "@shared/holds";
import { INTEGRATION_KIND_NAMES, type IntegrationApprovalChoice } from "@shared/integrations";
import type { ValidationForgeWrite } from "@shared/liveValidation";
import { fencedAnswer } from "@shared/outsideData";
import type {
  FeedbackAskFacts,
  ForgeWriteAsk,
  IntegrationAllowance,
  WriteAsk,
  WriteAskOutcome,
} from "@shared/writeAsk";
import { replaceableAsk, replacesRefusal } from "@shared/writeAsk";
import { appTool } from "../axi/appToolWords";
import {
  API_CALLS_PER_TASK,
  API_RESPONSE_MAX_BYTES,
  type ApiRoute,
  type Forge,
  type ForgeApi,
  type ForgeApiResponse,
  ForgeError,
  type ForgeRepo,
  type GithubReadInput,
  type GithubWriteInput,
  isSignInForgeFailure,
  type LocatedReleaseFile,
  OversizedAnswer,
  PLACED_RELEASE_FILE_REFUSAL,
  type ReleaseUpload,
  releaseFileIn,
  smallerPage,
} from "../forge";
import { fieldsRefusal } from "../forge/answerFields";
import { type ApiDialect, apiDialectAt, rawApiKind } from "../forge/api";
import { guardApiWrite } from "../forge/apiWriteGuard";
import { IntegrationOutcomeUnknown } from "../integrations";
import type { StandingDirections } from "../knowledge/directions";
import { ANSWER_WHOLE_MAX_CHARACTERS } from "../session/answerFiles";
import { progressCounter } from "../session/requestLimit";
import { storyLedgers } from "../storage/changeProjection";
import type { TaskService } from "../tasks/taskService";
import type { RepoRegistry } from "../workspace/repoRegistry";
import { render, rendered } from "./gatewayAnswer";
import {
  type KeepReason,
  notStandingWords,
  passedNothingWords,
  sentOnYesLine,
  sentOnYesWords,
  standingYes,
} from "./keptWriteYes";
import { routeWorkingBranches } from "./protectedBranches";
import { projectReadHeld, publicProjectRead } from "./readerPublicReads";

/** Thrown before a release file is sent, so an ask records it as nothing sent. */
const FILE_CHANGED_BEFORE_SEND = "The file changed before it was sent.";

/** An accepted start or rerun whose run the watch could not take up. */
function watchNotStarted(): string {
  return `The write was accepted, but its run watch could not start. Find the run with ${appTool("github_read")}, then call ${appTool("read_workflow")} with runId alone. Do not repeat the write.`;
}
function noRunNumber(): string {
  return `The write was accepted, but it supplied no run number to watch. Find the run with ${appTool("github_read")}, then call ${appTool("read_workflow")} with runId alone. Do not repeat the write.`;
}

/** The reading after a rerun may race GitHub queuing the job, so it tries a few times. */
const REREAD_ATTEMPTS = 3;
const REREAD_DELAY_MS = 2000;

/**
 * The crewmate's two API tools over the app's own sign-in (`github_read`,
 * `github_write`, `docs/forge.md`): JSON REST, plus a release file, to the host where the
 * task's project lives - GitHub, or GitLab with the key made there, and
 * the github.com sign-in for a task with no project or none the app has an
 * API for. A read reaches whatever the sign-in may read, past the host
 * policy's shape checks (`ForgeApi.route`), and the host's answer decides.
 * A write to the task's own project from a task that ships a change goes
 * at once, and so does a start or rerun of a run there from a task that only
 * answers (INF-729 way D); every other write is kept on the task as an ask
 * (FI3-1571 piece 4), which the captain's click on its card sends, once
 * (`sendAsk`), or, for a kept write the soft hold `kept-write` holds, a
 * yes of the captain's that still stands when the crewmate names it
 * (`passOnYes`). The host caps request, answer and calls, and never lets the
 * caller name a host, token or header. A rerun of a workflow run or job - a
 * pipeline or job retry on GitLab - records an existing reservation and
 * takes a check reading when this task has a pull request. Accepted starts
 * and reruns also arm the independent run watch from their exact run number.
 */
/** Where a task's calls go, and whose sign-in sends them. */
type Target = {
  api: ForgeApi;
  forge: Forge;
  via: ForgeWriteAsk["via"];
  /** Asked through the GitHub integration (docs/integrations.md), whatever the task's project is. */
  integration?: true;
};

/**
 * The label an unsafe data reader's answers are fenced with: its project's
 * host kind, so the reader knows where the words came from (docs/agents-reach.md,
 * "An unsafe data reader"). A reader's project always lives on one of these.
 */
export function readerFenceLabel(kind: ForgeKind): string {
  return kind === "gitlab" || kind === "bitbucket" ? `${kind}-data` : "github-data";
}
/** The longest label `readerFenceLabel` gives, which sizes a reader's longest answer. */
const READER_FENCE_LONGEST = "bitbucket-data";
/** Random bytes in each answer's fence value, as the integrations draw theirs. */
const READER_FENCE_BYTES = 8;
const READER_READ_REFUSAL =
  // i18n-exempt: served to the crewmate as a tool answer or write-answered outcome
  "Refused: an unsafe data reader reads only its own project, through its own sign-in: a /repos/{owner}/{repo}/... path of the task's project. Nothing was read.";
const READER_WRITE_REFUSAL =
  // i18n-exempt: served to the crewmate as a tool answer or write-answered outcome
  "Refused: an unsafe data reader writes only to its own project, through its own sign-in, as a JSON request. Nothing was kept or sent.";
const READER_NO_PROJECT_REFUSAL =
  // i18n-exempt: served to the crewmate as a tool answer or write-answered outcome
  "Refused: this unsafe data reader has no project, so it reads and writes nothing where projects live. Nothing was read, kept or sent.";
const BUILD_ROW_GITHUB_ONLY =
  // i18n-exempt: served to the crewmate as a tool answer
  "A Build row names an issue of an unsafe data reader's own project on GitHub, read through its own sign-in.";
const REPLACES_KEPT_REFUSAL =
  // i18n-exempt: served to the crewmate as a tool answer
  "Refused: replaces rewords an unsafe data reader's write waiting on its approval card, a JSON request with no allowance or file, so nothing was kept or sent.";
const READER_VALIDATION_REFUSAL =
  // i18n-exempt: served to the crewmate as a tool answer or write-answered outcome
  "Refused: an unsafe data reader's writes carry no validation effect. Nothing was kept or sent.";

/**
 * The longest unfenced answer an unsafe data reader is served: its answer must
 * reach its model whole, never as a saved file (`serveAnswerFiles`), since
 * its fence refuses the temporary folder and it has no shell.
 */
const READER_ANSWER_MAX =
  ANSWER_WHOLE_MAX_CHARACTERS -
  fencedAnswer("", {
    label: READER_FENCE_LONGEST,
    value: "0".repeat(READER_FENCE_BYTES * 2),
    at: 0,
  }).length;
const READER_NARROW =
  // i18n-exempt: served to the crewmate as a tool answer
  " Nothing was served. Ask for less: a smaller per_page, one item by its number, or a narrower path.";

/** Whose allowance the first mate's own calls count against: it has no task. */
const SEAT_CALLS = "seat:firstmate";

/**
 * An Automation rule's look (`readForLook`): the host's own read on its
 * tick, as the run watch's is, so it spends no caller's allowance; the
 * event's cadence bounds how often it reads.
 */
const LOOK_CALLS = "look:automation";

/**
 * A panel's calls (docs/integrations.md, "Panels"): a panel is no task and
 * no seat, so its calls spend no allowance; the action's own rule and the
 * same shape checks and caps bound them.
 */
const PANEL_CALLS = "panel:";

/** The host's address a forge with none of its own stands for. */
const GITHUB_HOST = "github.com";

/** What the captain's click on a kept write did (`GithubGatewayService.sendAsk`). */
export type WriteAskSent = {
  /** The host answered with a status under 300. */
  ok: boolean;
  /** The ask the click took; absent when it took none. */
  ask?: WriteAsk;
  /** `METHOD /path`, as it was kept. */
  call: string;
  place: string;
  outcome: WriteAskOutcome;
  /** The host's answer as github_write renders it, when it answered. */
  answer?: string;
  /** The captain's Allow for the rest of this task the click kept (INF-2993). */
  allowance?: IntegrationAllowance;
  /**
   * A reader's offer row: the offer it proposed and the choice the captain
   * picked, or none when Not now declined the card (docs/agents-reach.md,
   * "A reader's offer rows").
   */
  pick?: { offer: string; choice?: string };
};

export class GithubGatewayService {
  private readonly calls = new Map<string, number>();

  constructor(
    private readonly options: {
      tasks: TaskService;
      repos: RepoRegistry;
      forgeFor: (repo: ForgeRepo | undefined, fallbackDir?: string) => Forge;
      /** The github.com sign-in's forge, for a task whose project has no API, or none at all. */
      accountForge?: (host?: string) => Forge;
      /** The crewmate's check reading (`check_change` with no declaration). */
      readChecks: (taskId: string) => Promise<string>;
      now: () => number;
      /** Arm the independent run watch from an accepted own-project start or rerun. */
      watchRun?: (taskId: string, runId: number) => string;
      beforeValidationWrite?: (
        taskId: string,
        request: string,
        write: ValidationForgeWrite,
      ) => Promise<void>;
      sleep?: (ms: number) => Promise<void>;
      /** The standing directions, whose heard captain-origin rows a kept write may name as its yes. */
      directions?: Pick<StandingDirections, "standing">;
    },
  ) {}

  private presentReaderAsk?: (taskId: string, ask: ForgeWriteAsk) => void;

  /**
   * Who puts an unsafe data reader's kept write on its task's approval card
   * (`IntegrationAsks.askForge`): the crew, which is built after this gateway.
   */
  presentReaderAsksWith(
    present: (taskId: string, ask: ForgeWriteAsk) => void,
    waitsOnCard?: (taskId: string, askId: string) => boolean,
  ): void {
    this.presentReaderAsk = present;
    this.waitsOnCard = waitsOnCard;
  }

  /** Whether a reader's waiting write is on a card not withdrawn (`IntegrationAsks.waitsOnCard`). */
  private waitsOnCard?: (taskId: string, askId: string) => boolean;

  /** The task is an unsafe data reader (docs/agents-reach.md, "An unsafe data reader"). */
  private isReader(taskId: string): boolean {
    return this.options.tasks.get(taskId)?.shape?.unsafe_data_reader === true;
  }

  /**
   * An unsafe data reader's read: its own project only, through the project's
   * own sign-in, and the answer fenced whole as data from outside, with a
   * fresh fence each read so no answer can forge the closing mark.
   */
  private readerRead(
    taskId: string,
    input: GithubReadInput,
    through?: "account" | { host: string },
    propagate: boolean | "transient" = false,
  ): Promise<string> {
    return this.answerWith(
      () => this.readerTarget(taskId, through),
      async (target) => {
        const { api, via, integration } = target;
        if (through || integration || via !== "project")
          throw new ForgeError("refused", READER_READ_REFUSAL);
        const route = api.route(input.method ?? "GET", input.path);
        if (!route.own) throw new ForgeError("refused", READER_READ_REFUSAL);
        // Marked before the read: once it is asked for, its answer may reach the reader.
        if (!publicProjectRead(target.forge.kind, route.rest))
          this.options.tasks.delivery.markReaderHolds(taskId, projectReadHeld(route.rest));
        const answer = await this.readOn(taskId, api, input, READER_ANSWER_MAX);
        const fenced = this.readerFenced(answer, target.forge.kind);
        // Breaking a copied mark lengthens the words by one character each.
        if (fenced.length > ANSWER_WHOLE_MAX_CHARACTERS)
          throw new ForgeError(
            "refused",
            `The answer exceeds the ${ANSWER_WHOLE_MAX_CHARACTERS} characters an unsafe data reader's answer carries whole.${READER_NARROW}`,
          );
        return fenced;
      },
      propagate,
    );
  }

  /**
   * Where a reader's call goes: its own project, never the captain's own
   * sign-in, so a reader with no project is refused before any is chosen.
   */
  private readerTarget(taskId: string, through?: "account" | { host: string }): Target {
    if (!this.options.tasks.get(taskId)?.repoId)
      throw new ForgeError("refused", READER_NO_PROJECT_REFUSAL);
    return this.targetOf(taskId, through);
  }

  /**
   * Whether the task's project can be read by anyone, as its host says
   * (docs/agents-reach.md, "Web pages"): `none` for a task with no project,
   * `not-public` for one the host calls private or internal or that lives
   * only on this computer, and `unknown` when the host cannot say.
   */
  async projectVisibility(taskId: string): Promise<"public" | "not-public" | "none" | "unknown"> {
    const task = this.options.tasks.get(taskId);
    if (!task) return "unknown";
    if (!task.repoId) return "none";
    const repo = this.options.repos.get(task.repoId);
    if (!repo) return "unknown";
    try {
      const forge = this.options.forgeFor(repo, task.worktreeDir ?? undefined);
      if (forge.kind === "none") return "not-public";
      const destination = forge.storyDestination
        ? await forge.storyDestination()
        : await forge.attachments?.destination();
      if (!destination || !("visibility" in destination)) return "unknown";
      return destination.visibility === "public" ? "public" : "not-public";
    } catch {
      return "unknown";
    }
  }

  /** Words from outside, fenced with a fresh value so none can forge the closing mark. */
  private readerFenced(words: string, kind: ForgeKind): string {
    return fencedAnswer(words, {
      label: readerFenceLabel(kind),
      value: randomBytes(READER_FENCE_BYTES).toString("hex"),
      at: this.options.now(),
    });
  }

  /**
   * One read, and an answer past the JSON cap read again at the largest page
   * of it that fits (`smallerPage`), each try one call of the task's
   * allowance. Every try asks for fewer items than the last, so the tries
   * end; an answer no smaller page would shrink is refused, saying why.
   */
  read(
    taskId: string,
    input: GithubReadInput,
    through?: "account" | { host: string },
  ): Promise<string> {
    if (this.isReader(taskId)) return this.readerRead(taskId, input, through);
    return this.answer(taskId, ({ api }) => this.readOn(taskId, api, input), through);
  }

  /** Transient failures reach the crewmate's bounded retry; refusals remain answers. */
  readForCrew(taskId: string, input: GithubReadInput): Promise<string> {
    if (this.isReader(taskId)) return this.readerRead(taskId, input, undefined, "transient");
    return this.answer(
      taskId,
      ({ api }) => this.readOn(taskId, api, input),
      undefined,
      "transient",
    );
  }

  /**
   * The first mate's read through the github.com sign-in (the GitHub
   * integration, docs/integrations.md): it has no task, so its calls count
   * against the seat's own allowance, under the same shape checks and caps.
   */
  readAsSeat(input: GithubReadInput, host?: string): Promise<string> {
    return this.answerWith(
      () => this.accountTarget(host),
      ({ api }) => this.readOn(SEAT_CALLS, api, input),
    );
  }

  /**
   * An Automation rule's look at GitHub's events through the same sign-in
   * (docs/integrations.md, "GitHub's events"): a read, under the same shape
   * checks and answer cap, that throws when it cannot read, so the rule
   * keeps its place and waits.
   */
  readForLook(input: GithubReadInput, host?: string): Promise<string> {
    return this.answerWith(
      () => this.accountTarget(host),
      ({ api }) => this.readOn(LOOK_CALLS, api, input),
      true,
    );
  }

  /**
   * The first mate's change through the same sign-ins (INF-1108): the
   * integration let it run - its action Always allowed, a place Always
   * allow here kept, or the captain's click on its held call - so nothing
   * here asks again. It has no
   * task, so its calls count against the seat's own allowance; merges and
   * default-branch moves keep the merge card, and an outcome lost after the
   * request left is unknown, never sent again.
   */
  writeAsSeat(input: GithubWriteInput, host?: string): Promise<string> {
    return this.writeAs(SEAT_CALLS, input, host);
  }

  /** A panel's read through the github.com sign-in: it spends no allowance (`PANEL_CALLS`). */
  readAsPanel(panel: string, input: GithubReadInput, host?: string): Promise<string> {
    return this.answerWith(
      () => this.accountTarget(host),
      ({ api }) => this.readOn(`${PANEL_CALLS}${panel}`, api, input),
    );
  }

  /** A panel's change, once its action's rule, a kept place or a click let it run, under the seat's own guards. */
  writeAsPanel(panel: string, input: GithubWriteInput, host?: string): Promise<string> {
    return this.writeAs(`${PANEL_CALLS}${panel}`, input, host);
  }

  private writeAs(calls: string, input: GithubWriteInput, host?: string): Promise<string> {
    return this.answerWith(
      () => this.accountTarget(host),
      async ({ api, forge }) => {
        if (input.file !== undefined)
          throw new ForgeError("refused", "A release file goes only through a task's own write.");
        if (input.validationEffect !== undefined)
          throw new ForgeError(
            "refused",
            "A validation effect binds a task's own write. Nothing was sent.",
          );
        const body = input.body;
        let parsed: unknown;
        if (body !== undefined) {
          try {
            parsed = JSON.parse(body);
          } catch {
            throw new ForgeError("refused", "body must be JSON text.");
          }
        }
        const route = api.route(
          input.method,
          input.path,
          body === undefined ? 0 : Buffer.byteLength(body),
        );
        if (!route.write)
          throw new ForgeError("refused", "A change sends POST, PATCH, PUT or DELETE only.");
        const kind = apiDialectAt(forge.kind, forge.host);
        if (kind)
          await guardApiWrite(
            kind,
            route,
            parsed,
            () => forge.defaultBranch(),
            routeWorkingBranches(this.options.repos, route.path, this.options.tasks),
          );
        const response = await this.send(
          calls,
          api,
          route.method,
          route.path,
          body,
          undefined,
          forge.host ?? GITHUB_HOST,
          true,
        );
        if (response.status >= 500) throw new IntegrationOutcomeUnknown(render(response, api));
        if (response.status >= 300) throw new ForgeError("refused", render(response, api));
        return render(response, api);
      },
      true,
    );
  }

  /**
   * `most` bounds the answer as served, in characters: an unsafe data reader's
   * answer must reach its model whole (`READER_ANSWER_MAX`), so a longer one
   * is paged the same way as one past the JSON cap, and refused when no
   * smaller page would fit.
   */
  private async readOn(
    caller: string,
    api: ForgeApi,
    input: GithubReadInput,
    most?: number,
  ): Promise<string> {
    const route = api.route(input.method ?? "GET", input.path);
    if (route.write)
      throw new ForgeError("refused", `${appTool("github_read")} sends GET or HEAD only.`);
    const fields = input.fields;
    const unreadable = fields && fieldsRefusal(fields);
    if (unreadable) throw new ForgeError("refused", unreadable);
    let path = route.path;
    let served: number | undefined;
    const pageParam = api.pageParam ?? "per_page";
    const bound = most ?? API_RESPONSE_MAX_BYTES;
    // i18n-exempt: served to the crewmate as a tool answer
    const limit =
      most === undefined
        ? `${API_RESPONSE_MAX_BYTES / 1024} KiB read limit`
        : `${most} characters an unsafe data reader's answer carries whole`;
    for (;;) {
      const asked = new URLSearchParams(route.path.split("?")[1]).get(pageParam);
      const paged =
        served === undefined
          ? []
          : [
              `The answer ${asked === null ? "at the default page size" : `at ${pageParam}=${asked}`} exceeds the ${limit}, so this is ${api.place}'s page at ${pageParam}=${served}; nextPath continues at that size.`,
            ];
      // The served answer, or what held it past its bound. The fields a read
      // names are kept before it is measured, so the bound holds what reaches
      // the task, not the words it left out.
      const serve = (response: ForgeApiResponse, pastCap = false) => {
        const answer = rendered(response, api, paged, fields);
        if (!pastCap && most === undefined) return answer.text;
        // The JSON cap counts bytes; a reader's bound counts characters.
        const size = most === undefined ? Buffer.byteLength(answer.text) : answer.text.length;
        if (size <= bound) return answer.text;
        return new OversizedAnswer(
          size,
          fields ? JSON.stringify(answer.body) : response.body || null,
        );
      };
      let outcome: string | OversizedAnswer;
      try {
        outcome = serve(await this.send(caller, api, route.method, path));
      } catch (caught) {
        if (!(caught instanceof OversizedAnswer)) throw caught;
        outcome =
          fields && caught.answer && caught.answer.status < 300
            ? serve(caught.answer, true)
            : caught;
      }
      if (typeof outcome === "string") return outcome;
      const held = outcome;
      // i18n-exempt: served to the crewmate as a tool answer
      const over = most === undefined ? held.message : `The answer exceeds the ${limit}.`;
      if (route.method !== "GET")
        throw new ForgeError("refused", `${over}${most === undefined ? "" : READER_NARROW}`);
      const smaller = smallerPage(path, held, api.defaultPerPage, pageParam, bound);
      // A reader's answer, or one that keeps fields, is measured as rendered,
      // so a page can still miss by its estimate; each try must ask for fewer
      // items, so the tries end.
      if ("refused" in smaller || (served !== undefined && smaller.perPage >= served))
        throw new ForgeError(
          "refused",
          `${over} ${"refused" in smaller ? smaller.refused : "No smaller page fits."}${most === undefined ? "" : READER_NARROW}`,
        );
      path = api.route("GET", smaller.path).path;
      served = smaller.perPage;
    }
  }

  write(
    taskId: string,
    input: GithubWriteInput,
    through?: "account" | { host: string },
    integrationAllowed = false,
  ): Promise<string> {
    const reader = this.isReader(taskId);
    return this.answerWith(
      () => (reader ? this.readerTarget(taskId, through) : this.targetOf(taskId, through)),
      async (target) => {
        const { api, forge } = target;
        // An unsafe data reader writes only to its own project, through its own
        // sign-in, a JSON request alone: every one waits for the captain.
        if (
          reader &&
          (through || target.integration || target.via !== "project" || input.file !== undefined)
        )
          throw new ForgeError("refused", READER_WRITE_REFUSAL);
        if (reader && input.validationEffect !== undefined)
          throw new ForgeError("refused", READER_VALIDATION_REFUSAL);
        if (input.replaces !== undefined) this.guardReplaces(taskId, input);
        if (input.file !== undefined) {
          if (input.validationEffect !== undefined)
            throw new ForgeError(
              "refused",
              "A validation effect binds a JSON request, not a release file. No file was sent.",
            );
          return this.writeFile(taskId, target, input);
        }
        const body = input.body;
        let parsed: unknown;
        if (body !== undefined) {
          try {
            parsed = JSON.parse(body);
          } catch {
            throw new ForgeError("refused", "body must be JSON text.");
          }
        }
        const route = api.route(
          input.method,
          input.path,
          body === undefined ? 0 : Buffer.byteLength(body),
        );
        if (!route.write)
          throw new ForgeError(
            "refused",
            `${appTool("github_write")} sends POST, PATCH, PUT or DELETE only.`,
          );
        if (reader && !route.own) throw new ForgeError("refused", READER_WRITE_REFUSAL);
        // Merges and default-branch moves keep the merge card, asked or not (piece 1).
        const kind = apiDialectAt(forge.kind, forge.host);
        if ((route.own || target.via === "account") && kind) {
          await guardApiWrite(
            kind,
            route,
            parsed,
            () => forge.defaultBranch(),
            routeWorkingBranches(this.options.repos, route.path, this.options.tasks),
          );
        }
        this.guardPresentationWrite(taskId, forge, route, parsed);
        const keep =
          integrationAllowed && target.integration && !reader
            ? undefined
            : this.askReason(taskId, route, target);
        if (keep)
          return this.keepOrPass(taskId, target, route, keep, input.allowance, {
            body,
            validationEffect: input.validationEffect,
            replaces: input.replaces,
          });
        const dispatched = await this.dispatchBaseline(taskId, target, route, parsed);
        const response = await this.send(
          taskId,
          api,
          route.method,
          route.path,
          body,
          input.validationEffect,
          forge.host ?? GITHUB_HOST,
          integrationAllowed,
        );
        if (integrationAllowed && response.status >= 500)
          throw new IntegrationOutcomeUnknown(render(response, api));
        if (integrationAllowed && response.status >= 300)
          throw new ForgeError("refused", render(response, api));
        const answered = render(response, api);
        return `${answered}${await this.afterWrite(taskId, target, route, response, dispatched)}`;
      },
      integrationAllowed,
    );
  }

  /**
   * A release file (`docs/forge.md`, "Release files"): a regular file in the
   * working copy, streamed to the host's upload address. The own-project and
   * ask rules are the same as a JSON write. An ask keeps the path, not the bytes.
   */
  private async writeFile(
    taskId: string,
    target: Target,
    input: GithubWriteInput,
  ): Promise<string> {
    const { api, forge } = target;
    if (input.body !== undefined) {
      throw new ForgeError("refused", "A release file is the request; leave body out.");
    }
    if (input.method !== "POST") {
      throw new ForgeError("refused", "A release file is sent with POST.");
    }
    if (this.options.tasks.get(taskId)?.deviceId) {
      throw new ForgeError("refused", PLACED_RELEASE_FILE_REFUSAL);
    }
    const located = this.locateFile(taskId, input.file ?? "");
    const route = this.releaseRoute(api, input.path, located.filename, forge);
    const kind = apiDialectAt(forge.kind, forge.host);
    if ((route.own || target.via === "account") && kind) {
      await guardApiWrite(
        kind,
        route,
        undefined,
        () => forge.defaultBranch(),
        routeWorkingBranches(this.options.repos, route.path, this.options.tasks),
      );
    }
    const keep = this.askReason(taskId, route, target);
    if (keep)
      return this.keepOrPass(taskId, target, route, keep, input.allowance, { file: located.rel });
    const response = await this.sendFile(taskId, api, route, located);
    return `${render(response, api)}${await this.afterWrite(taskId, target, route, response)}`;
  }

  /**
   * Whether a number is an open issue of an unsafe data reader's own project
   * on GitHub, read through the project's own sign-in as one call of the
   * task's allowance (docs/agents-reach.md, "A reader's offer rows"). A
   * pull request shares the numbering and is never one; only GitHub's
   * issues are offered, since only they read the closing line a change
   * names its issue with.
   */
  async readerOpenIssue(
    taskId: string,
    issue: number,
  ): Promise<{ url: string; place: string } | { refused: string }> {
    let target: Target;
    try {
      target = this.targetOf(taskId);
    } catch (caught) {
      return { refused: messageOf(caught) };
    }
    const repoId = this.options.tasks.get(taskId)?.repoId;
    const origin = forgeOf(repoId ? this.options.repos.get(repoId)?.origin : undefined);
    if (
      !this.isReader(taskId) ||
      target.via !== "project" ||
      apiDialectAt(target.forge.kind, target.forge.host) !== "github" ||
      !origin.owner ||
      !origin.name
    )
      return { refused: BUILD_ROW_GITHUB_ONLY };
    let response: ForgeApiResponse;
    try {
      this.spend(taskId, target.api);
      const route = target.api.route(
        "GET",
        `/repos/${origin.owner}/${origin.name}/issues/${issue}`,
      );
      response = await target.api.call("GET", route.path);
    } catch (caught) {
      // i18n-exempt: a refusal the reader's model hears in its tool answer
      return { refused: `Could not read issue #${issue}: ${messageOf(caught)}` };
    }
    let read: { state?: unknown; pull_request?: unknown; html_url?: unknown } = {};
    try {
      read = JSON.parse(response.body);
    } catch {}
    // i18n-exempt: a refusal the reader's model hears in its tool answer
    if (response.status === 404 || response.status === 410)
      return { refused: `#${issue} is not an issue of this project.` };
    // i18n-exempt: a refusal the reader's model hears in its tool answer
    if (response.status >= 300 || typeof read.html_url !== "string")
      return {
        refused: `Could not read issue #${issue}: ${target.api.place} answered ${response.status}.`,
      };
    // i18n-exempt: a refusal the reader's model hears in its tool answer
    if (read.pull_request !== undefined)
      return { refused: `#${issue} is a pull request, not an issue.` };
    // i18n-exempt: a refusal the reader's model hears in its tool answer
    if (read.state !== "open") return { refused: `Issue #${issue} is not open.` };
    return { url: read.html_url, place: target.api.place };
  }

  /**
   * The captain's click on a `request_write` card (FI3-1571 piece 4): take
   * the kept write once - marked taken before anything is sent - and send
   * exactly what was kept, through the sign-in it was asked through. A call
   * that may have reached the host without an answer is unknown, and like
   * every taken ask it is never sent again. Spends one call of the task's
   * budget only when it is sent.
   */
  sendAsk(taskId: string, askId: string): Promise<WriteAskSent> {
    return this.sendTaken(taskId, this.options.tasks.delivery.takeWriteAsk(taskId, askId));
  }

  /**
   * Send a kept write the captain's click already took (`sendAsk`), or one
   * row of an approval card that lists an unsafe data reader's writes, whose
   * click took every row before the first was sent. Not now refuses it;
   * only Only this time sends it.
   */
  async sendTaken(
    taskId: string,
    taken: { ask: WriteAsk } | { refused: string },
    choice: IntegrationApprovalChoice = "once",
  ): Promise<WriteAskSent> {
    if ("refused" in taken) {
      return { ok: false, call: "", place: "", outcome: { kind: "refused", why: taken.refused } };
    }
    if (
      taken.ask.kind === "integration" ||
      taken.ask.kind === "web" ||
      taken.ask.kind === "build"
    ) {
      // An integration's ask runs through its binding (`IntegrationsService.sendAsk`),
      // a reader's web page through its page reader (`ReaderWebService.sendTaken`),
      // and an offer row is answered by the host (`BuildRows.answer`).
      // i18n-exempt: the why the crewmate's model hears in its write-answered wake
      const why =
        taken.ask.kind === "web"
          ? "a web page is not a write where a project lives, so it was not sent"
          : taken.ask.kind === "build"
            ? "a reader's offer row is not a write where a project lives, so nothing was sent"
            : "an integration's action is not a write where a project lives, so it was not sent";
      this.options.tasks.delivery.recordWriteAskOutcome(taskId, taken.ask.id, {
        kind: "refused",
        why,
      });
      return { ok: false, call: "", place: "", outcome: { kind: "refused", why } };
    }
    const ask = taken.ask;
    const done = (outcome: WriteAskOutcome, answer?: string): WriteAskSent => {
      this.options.tasks.delivery.recordWriteAskOutcome(taskId, ask.id, outcome);
      return {
        ok: outcome.kind === "answered" && outcome.status < 300,
        ask,
        call: `${ask.method} ${ask.path}`,
        place: ask.place,
        outcome,
        ...(answer !== undefined ? { answer } : {}),
      };
    };
    if (choice === "deny")
      // i18n-exempt: served to the crewmate as a tool answer or write-answered outcome
      return done({ kind: "refused", why: "The captain chose Not now. Nothing was sent." });
    if (choice !== "once")
      return done({
        kind: "refused",
        // i18n-exempt: served to the crewmate as a tool answer or write-answered outcome
        why: "a write where a project lives is sent only once, on Only this time, so it was not sent",
      });
    let target: Target;
    let route: ApiRoute;
    let located: LocatedReleaseFile | undefined;
    try {
      // A write asked through the github.com sign-in goes through it, as
      // asked - the GitHub integration's included, whatever the task's
      // project became (docs/integrations.md).
      target = ask.via === "account" ? this.accountTarget(ask.host) : this.targetOf(taskId);
      if (
        target.via !== ask.via ||
        target.forge.kind !== ask.kind ||
        (target.forge.host ?? GITHUB_HOST) !== ask.host
      ) {
        return done({
          kind: "refused",
          why: `where it goes changed since it was asked (now ${target.api.place}), so it was not sent`,
        });
      }
      if (ask.file !== undefined) {
        if (this.options.tasks.get(taskId)?.deviceId) {
          throw new ForgeError("refused", PLACED_RELEASE_FILE_REFUSAL);
        }
        located = this.locateFile(taskId, ask.file);
        route = this.releaseRoute(target.api, ask.path, located.filename, target.forge);
      } else {
        route = target.api.route(
          ask.method,
          ask.path,
          ask.body === undefined ? 0 : Buffer.byteLength(ask.body),
        );
      }
      if (!route.write) throw new ForgeError("refused", "only a write is asked for.");
      const { forge } = target;
      const kind = apiDialectAt(forge.kind, forge.host);
      if ((route.own || target.via === "account") && kind) {
        const body = ask.body === undefined ? undefined : JSON.parse(ask.body);
        await guardApiWrite(
          kind,
          route,
          body,
          () => forge.defaultBranch(),
          routeWorkingBranches(this.options.repos, route.path, this.options.tasks),
        );
      }
      this.guardPresentationWrite(
        taskId,
        forge,
        route,
        ask.body === undefined ? undefined : JSON.parse(ask.body),
      );
      this.spend(taskId, target.api);
      await this.beforeValidationWrite(
        taskId,
        ask.validationEffect,
        ask.host,
        route.method,
        route.path,
        ask.body,
      );
    } catch (caught) {
      return done({ kind: "refused", why: messageOf(caught) });
    }
    let response: ForgeApiResponse;
    try {
      response = located
        ? await this.sendFile(taskId, target.api, route, located, { spent: true })
        : await target.api.call(route.method, route.path, ask.body);
    } catch (caught) {
      // beforeSend is set only when nothing was sent. A later refusal may already have reached the host.
      const beforeSend = caught instanceof ForgeError && caught.beforeSend;
      return isSignInForgeFailure(caught) || beforeSend
        ? done({ kind: "refused", why: messageOf(caught) })
        : done({ kind: "unknown", why: messageOf(caught) });
    }
    const answer = `${render(response, target.api)}${await this.afterWrite(taskId, target, route, response)}`;
    // A reader's sent write answers with words strangers wrote, such as an
    // issue's body, and reaches it under the captain's click.
    return done(
      { kind: "answered", status: response.status, requestId: response.requestId },
      this.isReader(taskId) ? this.readerFenced(answer, target.forge.kind) : answer,
    );
  }

  /** Raw JSON writes cannot bypass this task's all-attachments-first publication barrier. */
  private guardPresentationWrite(
    taskId: string,
    forge: Forge,
    route: ApiRoute,
    body: unknown,
  ): void {
    // Every description host uses the story owner, including servers without native uploads.
    if (!route.own || (!forge.storyDestination && !forge.attachments)) return;
    const record = this.options.tasks.get(taskId);
    if (record?.shape?.deliverable === "answer") return;
    const rest = route.rest
      .split("/")
      .map((part) => decodeURIComponent(part))
      .join("/")
      .replace(/\/+$/, "");
    const kind = apiDialectAt(forge.kind, forge.host) ?? "github";
    if (route.method === "POST" && rest === KIND_REST[kind].opensChange)
      throw new ForgeError(
        "refused",
        `Use ${appTool("prepare_change")} and ${appTool("open_change")} to publish this task's saved story with its ${CHANGE_REQUEST_HOSTS[rawApiKind(forge.kind) ?? "github"].changeWord}. Native media hosts confirm every selected attachment first.`,
      );
    // Every change keeps its own story (INF-2490), so each one's description is guarded.
    const delivery = record?.delivery;
    const changes = record ? this.options.tasks.changesFor(taskId) : [];
    const guarded = storyLedgers(delivery).map(
      (ledger) =>
        ledger.publication?.number ??
        ledger.published?.number ??
        (ledger === delivery?.presentation
          ? delivery.prNumber
          : changes.find((change) => change.head.branch === (ledger.branch ?? record?.branch))
              ?.handle?.number),
    );
    // Compare by value: GitHub reads pulls/036 as pull request 36 (INF-285 G1).
    const description = KIND_REST[kind].description;
    const named = description.path.exec(rest);
    // GitLab also reads a field from the query string (INF-290 F1), so either place names it.
    const query = new URLSearchParams(route.path.split("?")[1] ?? "");
    if (
      route.method === description.method &&
      named &&
      guarded.includes(Number(named[1])) &&
      description.fields.some(
        (field) => (body !== null && typeof body === "object" && field in body) || query.has(field),
      )
    )
      throw new ForgeError(
        "refused",
        `Update this task's description through its saved story with ${appTool("open_change")}; raw writes cannot replace its evidence region. To change only the words around the story, pass around to ${appTool("open_change")}.`,
      );
  }

  /**
   * Why a write waits on the captain instead of going at once, or undefined
   * when it goes: it reaches past the task's own project, the task only
   * answers or does an outside action and the write is not a run start or
   * rerun on its own project (INF-729 way D), or it goes through the
   * github.com sign-in. It is soft (`kept-write`) where the captain's yes may
   * stand in for the click: a write on the task's own project, or through the
   * github.com sign-in, from a task that is no unsafe data reader. A reader's
   * writes, the GitHub integration's and a write to another project through
   * the project's own API keep the click alone (INF-6987's picks: the
   * reader's route A, and each integration action keeps its Settings rule).
   */
  private askReason(taskId: string, route: ApiRoute, target: Target): KeepReason | undefined {
    if (this.isReader(taskId))
      return {
        // i18n-exempt: served to the crewmate as a tool answer or write-answered outcome
        why: "this task reads words strangers can write, so every write it makes, run starts included, waits for the captain",
        soft: false,
      };
    if (target.integration) {
      return {
        why: `it goes through the ${integrationName(target.forge)} integration, and every change there asks the captain`,
        soft: false,
      };
    }
    if (target.via === "account") {
      return {
        why: this.options.tasks.get(taskId)?.repoId
          ? "this task's project has no API where it lives, so its writes go through the captain's github.com sign-in, and each one asks the captain"
          : "this task has no project, so its writes go through the captain's github.com sign-in, and each one asks the captain",
        soft: true,
      };
    }
    const shape = this.options.tasks.get(taskId)?.shape;
    if (shape?.deliverable === "answer" && !startsRun(target.forge, route)) {
      return {
        why: "this task only answers, so every write it makes but a run start or rerun on its own project asks the captain",
        soft: route.own,
      };
    }
    // An outside action's reply or close is the captain's to send (docs/task-graph.md,
    // "A side-effect task"), whatever constraint the task was filed with.
    if (shape?.side_effect && !startsRun(target.forge, route)) {
      return {
        // i18n-exempt: served to the crewmate as a tool answer or write-answered outcome
        why: "this task does an outside action, so every write it makes but a run start or rerun on its own project asks the captain",
        soft: route.own,
      };
    }
    if (!route.own)
      return {
        why: "it goes outside this task's own project, so it asks the captain",
        soft: false,
      };
    return undefined;
  }

  /**
   * A reword (`GithubWriteInput.replaces`) is an unsafe data reader's JSON
   * write kept for the captain's click; which waiting write it may replace
   * `keepAsk` checks once the call is built (`replaceableAsk`).
   */
  private guardReplaces(taskId: string, input: GithubWriteInput): void {
    if (input.file !== undefined || input.allowance !== undefined || !this.isReader(taskId))
      throw new ForgeError("refused", REPLACES_KEPT_REFUSAL);
  }

  /**
   * A write the task keeps for the captain: kept for their click, or, when
   * the crewmate names a yes for a soft keep, sent once on that yes while it
   * still stands. The ask is kept first and taken before anything is sent,
   * so like a clicked ask it is never sent again; a named yes that no longer
   * stands keeps and sends nothing, and on a keep that is not soft it passes
   * nothing and the write is kept as without it.
   */
  private keepOrPass(
    taskId: string,
    target: Target,
    route: ApiRoute,
    keep: KeepReason,
    allowance: string | undefined,
    call: { body?: string; file?: string; validationEffect?: string; replaces?: string },
  ): Promise<string> | string {
    if (allowance !== undefined && keep.soft)
      return this.passOnYes(taskId, target, route, allowance, call);
    const kept = this.keepAsk(taskId, target, route, keep, call);
    return allowance === undefined ? kept : `${kept}\n${passedNothingWords(allowance)}`;
  }

  private async passOnYes(
    taskId: string,
    target: Target,
    route: ApiRoute,
    allowance: string,
    call: { body?: string; file?: string; validationEffect?: string },
  ): Promise<string> {
    const yes = standingYes(this.options.tasks, taskId, allowance, this.options.directions);
    if (!yes) return notStandingWords(allowance);
    const ask = this.askOf(target, route, call, yes.card);
    this.options.tasks.delivery.keepWriteAsk(taskId, ask);
    const sent = await this.sendTaken(
      taskId,
      this.options.tasks.delivery.takeWriteAsk(taskId, ask.id),
    );
    if (sent.ask) {
      const line = sentOnYesLine(sent, yes.words);
      this.options.tasks.note(taskId, line.text, {
        news: false,
        feed: true,
        actor: "host",
        data: { said: line.said },
      });
    }
    return sentOnYesWords(sent, yes.card);
  }

  /**
   * A /feedback report's issue or comment (docs/feedback.md): always kept for
   * the captain's click, through the github.com sign-in, whatever the task's
   * own project is, so not even a task on Infinitary's own project sends one
   * at once. The click sends it through `sendAsk` like any kept write.
   */
  keepFeedback(
    taskId: string,
    write: { path: string; body: string; feedback: FeedbackAskFacts },
  ): string {
    const target = this.accountTarget(GITHUB_HOST);
    const route = target.api.route("POST", write.path, Buffer.byteLength(write.body));
    const ask: ForgeWriteAsk = {
      id: `wa${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      kind: "github",
      host: target.forge.host ?? GITHUB_HOST,
      place: target.api.place,
      via: "account",
      method: "POST",
      path: route.path,
      body: write.body,
      feedback: write.feedback,
      at: this.options.now(),
    };
    this.options.tasks.delivery.keepWriteAsk(taskId, ask);
    return ask.id;
  }

  /** The exact call a write keeps, named by a fresh ask id, and the yes it was sent on. */
  private askOf(
    target: Target,
    route: ApiRoute,
    call: { body?: string; file?: string; validationEffect?: string },
    yes?: string,
  ): ForgeWriteAsk {
    return {
      id: `wa${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      kind: changeRequestKind(target.forge.kind) ?? "github",
      host: target.forge.host ?? GITHUB_HOST,
      place: target.api.place,
      via: target.via,
      ...(route.own && target.via === "project" ? { own: true as const } : {}),
      method: route.method as ForgeWriteAsk["method"],
      path: route.path,
      ...(call.body !== undefined ? { body: call.body } : {}),
      ...(call.file !== undefined ? { file: call.file } : {}),
      ...(call.validationEffect ? { validationEffect: call.validationEffect } : {}),
      ...(yes !== undefined ? { yes } : {}),
      at: this.options.now(),
    };
  }

  /** Keep a write for the captain's click and tell the crewmate how to ask. */
  private keepAsk(
    taskId: string,
    target: Target,
    route: ApiRoute,
    keep: KeepReason,
    call: { body?: string; file?: string; validationEffect?: string; replaces?: string },
  ): string {
    const { why } = keep;
    const ask = this.askOf(target, route, call);
    if (call.replaces !== undefined) {
      const old = this.options.tasks
        .get(taskId)
        ?.delivery?.writeAsks?.find((one) => one.id === call.replaces);
      if (
        !old ||
        !replaceableAsk(old, ask) ||
        (this.waitsOnCard && !this.waitsOnCard(taskId, old.id))
      )
        throw new ForgeError("refused", `Refused: ${replacesRefusal(call.replaces)}`);
    }
    this.options.tasks.delivery.keepWriteAsk(taskId, ask, call.replaces);
    // A reword keeps the id of the ask it replaced (`withWriteAsk`).
    const kept: ForgeWriteAsk = call.replaces === undefined ? ask : { ...ask, id: call.replaces };
    const replaced =
      call.replaces === undefined
        ? ""
        : // i18n-exempt: served to the crewmate as a tool answer
          ` These words replace its earlier ones in its row, which are never sent.`;
    if (this.isReader(taskId) && this.presentReaderAsk) {
      this.presentReaderAsk(taskId, kept);
      return [
        // i18n-exempt: served to the crewmate as a tool answer or write-answered outcome
        `Not sent: ${why}. Kept as ask ${kept.id}: ${ask.method} ${ask.path} on ${ask.place}.${replaced}`,
        // i18n-exempt: served to the crewmate as a tool answer or write-answered outcome
        "The app put it on its own approval card for the captain, joined with this task's other waiting writes. Do not emit a card for it.",
        // i18n-exempt: served to the crewmate as a tool answer or write-answered outcome
        `Only the captain's click sends it, once, and you then hear what came of it (write-answered). Never send it another way.`,
      ].join("\n");
    }
    const dialect = apiDialectAt(ask.kind, ask.host);
    const numbered = dialect ? KIND_REST[dialect].numberedProject : undefined;
    const byNumber =
      numbered && target.via === "project" && numbered.path.test(ask.path)
        ? ` If it is your own project, ${numbered.hint}, and the write goes at once.`
        : "";
    return [
      `Not sent: ${why}. Kept as ask ${ask.id}: ${ask.method} ${ask.path} on ${ask.place}.${byNumber}`,
      `To ask, ${appTool("emit_card")} with one action whose effect is {"kind":"request_write","ask":"${ask.id}"} and no label - the app adds the exact call and names the button - beside your own Not now, and say in the body why it is needed.`,
      // i18n-exempt: served to the crewmate as a tool answer
      keep.soft
        ? `The captain's click sends it once, and you then hear ${ask.place}'s answer; never send it around the app. ${softHoldWords("kept-write", "crewmate")}`
        : `Only the captain's click sends it, once, and you then hear ${ask.place}'s answer. Never send it another way.`,
    ].join("\n");
  }

  /**
   * Where the task's calls go: the host where its project lives, or the
   * github.com sign-in for a task with no project or one whose project
   * lives where the app has no JSON API - kept on this computer, or on a
   * plain Git host (FI3-1571 pieces 3 and 4).
   */
  private targetOf(taskId: string, through?: "account" | { host: string }): Target {
    const task = this.options.tasks.get(taskId);
    if (!task) throw new ForgeError("not-found", "The task is no longer available.");
    // The GitHub integration reaches GitHub itself, whatever the task's project is.
    if (through)
      return {
        ...this.accountTarget(through === "account" ? undefined : through.host),
        integration: true,
      };
    const repo = task.repoId ? this.options.repos.get(task.repoId) : undefined;
    if (task.repoId && !repo) {
      throw new ForgeError("not-found", "The task's project is no longer registered.");
    }
    const forge = repo ? this.options.forgeFor(repo, task.worktreeDir ?? undefined) : undefined;
    if (forge?.api) return { api: forge.api, forge, via: "project" };
    const account = this.options.accountForge?.();
    if (account?.api) return { api: account.api, forge: account, via: "account" };
    throw new ForgeError("unsupported", "This project's host has no JSON API the app can reach.");
  }

  private accountTarget(host?: string): Target {
    const account = this.options.accountForge?.(host);
    if (account?.api) return { api: account.api, forge: account, via: "account" };
    throw new ForgeError("unsupported", "The app has no GitHub connection to call.");
  }

  private locateFile(taskId: string, file: string): LocatedReleaseFile {
    const located = releaseFileIn(this.options.tasks.get(taskId)?.worktreeDir, file);
    if ("refusal" in located) throw new ForgeError("refused", located.refusal);
    return located;
  }

  private releaseRoute(api: ForgeApi, rawPath: string, filename: string, forge?: Forge): ApiRoute {
    if (!api.releaseUpload || !api.upload) {
      throw new ForgeError(
        "refused",
        forge?.noRunsWords ?? "This host does not take a release file.",
      );
    }
    return api.releaseUpload(rawPath, filename);
  }

  /** A file replaced after it was checked is not sent. This runs before the request. */
  private fileUnchanged(located: LocatedReleaseFile): void {
    const stat = lstatSync(located.path, { throwIfNoEntry: false });
    if (!stat || stat.isSymbolicLink() || !stat.isFile() || stat.size !== located.size) {
      throw new ForgeError("refused", FILE_CHANGED_BEFORE_SEND, true);
    }
  }

  /** Stream the file. The size is read again so a replaced file is not sent. */
  private async sendFile(
    taskId: string,
    api: ForgeApi,
    route: ApiRoute,
    located: LocatedReleaseFile,
    options: { spent?: boolean } = {},
  ): Promise<ForgeApiResponse> {
    if (!api.upload) throw new ForgeError("refused", "This host does not take a release file.");
    this.fileUnchanged(located);
    if (!options.spent) this.spend(taskId, api);
    const source =
      located.size === 0
        ? Readable.from([])
        : createReadStream(located.path, { start: 0, end: located.size - 1 });
    // Bytes read for the upload are a crewmate request's progress at the
    // home's limit, whichever host takes them.
    const counted = progressCounter();
    const file: ReleaseUpload = {
      // pipeline carries a read error on to the upload.
      stream: pipeline(
        source,
        new PassThrough({
          transform(chunk, _encoding, done) {
            counted();
            done(null, chunk);
          },
        }),
        () => undefined,
      ),
      size: located.size,
      contentType: located.contentType,
      filename: located.filename,
    };
    try {
      return await api.upload(route, file);
    } finally {
      // The answer waits for the file itself to close, not only the stream it feeds.
      await Promise.all([closed(file.stream), closed(source)]);
    }
  }

  private async send(
    taskId: string,
    api: ForgeApi,
    method: Parameters<ForgeApi["call"]>[0],
    path: string,
    body?: string,
    validationEffect?: string,
    host = GITHUB_HOST,
    integrationCall = false,
  ): Promise<ForgeApiResponse> {
    this.spend(taskId, api);
    await this.beforeValidationWrite(taskId, validationEffect, host, method, path, body);
    try {
      return await api.call(method, path, body);
    } catch (caught) {
      if (
        !integrationCall ||
        isSignInForgeFailure(caught) ||
        (caught instanceof ForgeError && caught.beforeSend)
      )
        throw caught;
      throw new IntegrationOutcomeUnknown(messageOf(caught));
    }
  }

  private async beforeValidationWrite(
    taskId: string,
    request: string | undefined,
    host: string,
    method: ApiRoute["method"],
    path: string,
    body?: string,
  ): Promise<void> {
    if (!request) return;
    if (!this.options.beforeValidationWrite)
      throw new ForgeError(
        "refused",
        "Validation approval cannot be checked here; nothing was sent.",
      );
    if (method === "GET" || method === "HEAD")
      throw new ForgeError("refused", "A validation write approval cannot authorize a read.");
    try {
      await this.options.beforeValidationWrite(taskId, request, {
        host,
        method,
        path,
        ...(body === undefined
          ? {}
          : { bodyDigest: createHash("sha256").update(body).digest("hex") }),
      });
    } catch (caught) {
      // This is the host's preflight, before the API has been called, not an unknown network outcome.
      throw new ForgeError(
        "refused",
        caught instanceof Error
          ? caught.message
          : "Validation approval could not be checked; nothing was sent.",
      );
    }
  }

  private spend(taskId: string, api: ForgeApi): void {
    if (taskId === LOOK_CALLS || taskId.startsWith(PANEL_CALLS)) return;
    const used = this.calls.get(taskId) ?? 0;
    if (used >= API_CALLS_PER_TASK) {
      throw new ForgeError(
        "refused",
        `This task used its ${API_CALLS_PER_TASK} ${api.place} calls.`,
      );
    }
    this.calls.set(taskId, used + 1);
  }

  /**
   * The workflow's dispatched runs before a GitHub dispatch that will not
   * return its run's number (no `"return_run_details": true`), so the run
   * it starts can still be watched (INF-1428): afterwards, the one run of
   * that workflow on that ref missing here is its run. One budgeted call,
   * taken only while the dispatch itself still fits the budget; a failed
   * read only means no run is found.
   */
  private async dispatchBaseline(
    taskId: string,
    target: Target,
    route: ApiRoute,
    parsed: unknown,
  ): Promise<DispatchBaseline | undefined> {
    if (!this.options.watchRun || !route.own || target.via !== "project") return undefined;
    if (route.method !== "POST" || !isDispatch(target.forge, restOf(route))) return undefined;
    const body = objectOf(parsed);
    if (body.return_run_details === true) return undefined;
    if ((this.calls.get(taskId) ?? 0) + 2 > API_CALLS_PER_TASK) return undefined;
    const ref = typeof body.ref === "string" ? body.ref.replace(/^refs\/(heads|tags)\//, "") : "";
    try {
      const runs = await this.dispatchedRuns(taskId, target.api, route);
      return runs ? { ids: new Set(runs.map((run) => run.id)), ref } : undefined;
    } catch {
      return undefined;
    }
  }

  /** The newest dispatched runs of a dispatch route's workflow, or undefined when unreadable. */
  private async dispatchedRuns(
    taskId: string,
    api: ForgeApi,
    route: ApiRoute,
  ): Promise<{ id: number; ref: string }[] | undefined> {
    const path = `${route.path.split("?")[0]?.replace(/\/dispatches$/, "/runs")}?event=workflow_dispatch&per_page=20`;
    const response = await this.send(taskId, api, "GET", path);
    if (response.status >= 300) return undefined;
    const runs = responseObject(response).workflow_runs;
    if (!Array.isArray(runs)) return undefined;
    return runs.flatMap((run) => {
      const { id, head_branch: ref } = objectOf(run);
      return typeof id === "number" && Number.isSafeInteger(id)
        ? [{ id, ref: typeof ref === "string" ? ref : "" }]
        : [];
    });
  }

  /**
   * The run a dispatch with no run number started (INF-1428): the one
   * dispatched run of its workflow, on its ref, that was not there before
   * it was sent. Reread a few times while GitHub queues it; two new runs
   * are someone else's race, and the app never guesses between them.
   */
  private async findDispatchedRun(
    taskId: string,
    api: ForgeApi,
    route: ApiRoute,
    before: DispatchBaseline,
  ): Promise<number | undefined> {
    const sleep = this.options.sleep ?? ((ms) => new Promise<void>((done) => setTimeout(done, ms)));
    for (let attempt = 1; attempt <= REREAD_ATTEMPTS; attempt++) {
      await sleep(REREAD_DELAY_MS);
      let runs: { id: number; ref: string }[] | undefined;
      try {
        runs = await this.dispatchedRuns(taskId, api, route);
      } catch {
        return undefined;
      }
      if (!runs) return undefined;
      const fresh = runs.filter(
        (run) => !before.ids.has(run.id) && (!before.ref || run.ref === before.ref),
      );
      if (fresh.length > 1) return undefined;
      if (fresh[0]) return fresh[0].id;
    }
    return undefined;
  }

  /**
   * A comment, reply or review this task's crewmate sent, on whichever
   * project it went to, is kept on the task, so the comment reading never
   * wakes it about its own words, which appear under the same sign-in as the
   * person's own (docs/forge.md, "Comments on a pull request").
   */
  private noteSentComment(
    taskId: string,
    forge: Forge,
    rest: string,
    response: ForgeApiResponse,
  ): void {
    const kind = apiDialectAt(forge.kind, forge.host);
    const write = kind ? KIND_REST[kind].commentWrite : undefined;
    if (!write?.test((rest.split("?")[0] ?? "").replace(/\/+$/, ""))) return;
    let id: unknown;
    try {
      id = responseObject(response).id;
    } catch {
      return;
    }
    if (typeof id !== "number") return;
    const sent = this.options.tasks.get(taskId)?.delivery?.sentComments ?? [];
    if (!sent.includes(id))
      this.options.tasks.delivery.recordChangeEvidence(taskId, { sentComments: [...sent, id] });
  }

  /** Watch only exact run identities from successful own-project writes, never guess by version. */
  private async afterWrite(
    taskId: string,
    target: Target,
    route: ApiRoute,
    response: ForgeApiResponse,
    dispatched?: DispatchBaseline,
  ): Promise<string> {
    if (response.status < 300 && route.method === "POST")
      this.noteSentComment(
        taskId,
        target.forge,
        route.rest.split("/").map(decodeURIComponent).join("/"),
        response,
      );
    if (response.status >= 300 || !route.own || target.via !== "project") return "";
    const notes: string[] = [];
    const rest = route.rest.split("/").map(decodeURIComponent).join("/");
    const dispatch = isDispatch(target.forge, rest);
    const pipeline = isPipelineStart(target.forge, rest);
    const started = startsRun(target.forge, route);
    // A reservation bound to a workflow run is dated only by that run's rerun (INF-688).
    const bound = route.rerun
      ? this.options.tasks.get(taskId)?.delivery?.ciRepair?.rerun?.runId
      : undefined;
    let runId: unknown;
    let unread = false;
    if (started && (this.options.watchRun || bound !== undefined)) {
      try {
        const body = responseObject(response);
        if (dispatch) runId = body.workflow_run_id;
        else if (pipeline)
          runId =
            body[
              KIND_REST[apiDialectAt(target.forge.kind, target.forge.host) ?? "github"]
                .startedRun ?? "id"
            ];
        else {
          const run = rest.match(/^(?:actions\/runs|pipelines)\/(\d+)\//);
          if (run) runId = Number(run[1]);
          else if (
            KIND_REST[apiDialectAt(target.forge.kind, target.forge.host) ?? "github"].retryNamesRun
          )
            runId = objectOf(body.pipeline).id;
          else {
            // GitHub's job rerun is empty: the job itself supplies the parent run number.
            const jobPath = route.path.split("?")[0]?.replace(/\/[^/]+$/, "");
            if (jobPath) {
              const job = await this.send(taskId, target.api, "GET", jobPath);
              if (job.status < 300) runId = responseObject(job).run_id;
            }
          }
        }
      } catch {
        unread = true;
      }
    }
    let found = false;
    if (dispatch && !isRunNumber(runId) && dispatched && this.options.watchRun) {
      runId = await this.findDispatchedRun(taskId, target.api, route, dispatched);
      found = isRunNumber(runId);
      if (found) unread = false;
    }
    const known = isRunNumber(runId);
    if (this.options.watchRun && started) {
      let note = unread ? watchNotStarted() : noRunNumber();
      if (known) {
        try {
          note = `${found ? `The dispatch returned no run number; run ${runId} is the one new dispatched run of that workflow on that ref since it was sent. ` : ""}${this.options.watchRun(taskId, runId as number)}`;
        } catch {
          note = watchNotStarted();
        }
      }
      notes.push(note);
    }
    if (route.rerun) {
      this.spendRerun(taskId, known ? (runId as number) : undefined);
      // Non-PR reruns have no check reading to make; preserve the PR seam when a change exists.
      if (this.options.tasks.get(taskId)?.delivery?.prNumber || !this.options.watchRun)
        notes.push(await this.armWatch(taskId));
    }
    return notes.length ? `\n\n${notes.join("\n\n")}` : "";
  }

  /**
   * Date the task's one reservation when this rerun is the one it reserved:
   * a rerun of the run it names (INF-688), or else a rerun at the change's
   * current head.
   */
  private spendRerun(taskId: string, runId: number | undefined): void {
    const delivery = this.options.tasks.get(taskId)?.delivery;
    const ledger = structuredClone(delivery?.ciRepair);
    // Reservation is diagnosis bookkeeping, not permission to use the host's API.
    // Do not invent one, spend an old head's or another run's, or rewrite a prior receipt.
    const reserved = ledger?.rerun;
    if (
      !ledger ||
      !reserved ||
      reserved.startedAt !== undefined ||
      (reserved.runId !== undefined
        ? reserved.runId !== runId
        : reserved.headSha !== delivery?.headSha)
    )
      return;
    reserved.startedAt = this.options.now();
    this.options.tasks.delivery.recordChangeEvidence(
      taskId,
      { ciRepair: ledger },
      { kind: "ci", text: "Failed-job rerun started", actor: "crewmate" },
    );
  }

  /** Read the checks until the rerun shows as running, which arms the host's watch. */
  private async armWatch(taskId: string): Promise<string> {
    const sleep = this.options.sleep ?? ((ms) => new Promise<void>((done) => setTimeout(done, ms)));
    let reading = "";
    for (let attempt = 1; attempt <= REREAD_ATTEMPTS; attempt++) {
      reading = await this.options.readChecks(taskId);
      if (this.options.tasks.get(taskId)?.delivery?.ciWatch) return reading;
      if (attempt < REREAD_ATTEMPTS) await sleep(REREAD_DELAY_MS);
    }
    return `${reading}\nThe rerun was accepted, but the checks did not read as running yet; read them again with ${appTool("check_change")} once.`;
  }

  /** Run a call against the task's host; a failure is its answer, naming that host. */
  private answer(
    taskId: string,
    run: (target: Target) => Promise<string>,
    through?: "account" | { host: string },
    propagate: boolean | "transient" = false,
  ): Promise<string> {
    return this.answerWith(() => this.targetOf(taskId, through), run, propagate);
  }

  private async answerWith(
    targetOf: () => Target,
    run: (target: Target) => Promise<string>,
    propagate: boolean | "transient" = false,
  ): Promise<string> {
    let place = "GitHub";
    try {
      const target = targetOf();
      place = target.api.place;
      return await run(target);
    } catch (caught) {
      if (
        propagate === true ||
        (propagate === "transient" &&
          caught instanceof ForgeError &&
          caught.failure === "transient")
      )
        throw caught;
      if (caught instanceof ForgeError)
        return `Cannot call ${place} (${caught.failure}): ${caught.message}`;
      return `Cannot call ${place}: the request failed before ${place} answered.`;
    }
  }
}

/**
 * Destroy a release file's stream and wait until it has closed. A stream the
 * host refused before reading (a missing release, a refused sign-in) may still
 * have its open queued; the upload's answer is already decided, so a late open
 * error is dropped rather than left with no listener (INF-773, INF-777).
 */
function closed(stream: Readable): Promise<void> {
  stream.on("error", () => {});
  if (stream.closed) return Promise.resolve();
  return new Promise((resolve) => {
    stream.once("close", () => resolve());
    stream.destroy();
  });
}

function isDispatch(forge: Forge, rest: string): boolean {
  return forge.kind === "github" && /^actions\/workflows\/[^/]+\/dispatches$/.test(rest);
}

function isPipelineStart(forge: Forge, rest: string): boolean {
  const kind = apiDialectAt(forge.kind, forge.host);
  return kind !== undefined && KIND_REST[kind].startsPipeline === rest.replace(/\/+$/, "");
}

/**
 * Each kind's own REST paths the gateway reads: where a change is opened,
 * where a pipeline starts and which field of its answer is the run's number,
 * whether a retry answers with its run, which write sends a comment on a
 * change, and how a project is named by an id rather than its path.
 */
const KIND_REST: Record<
  ApiDialect,
  {
    opensChange: string;
    /** The call that rewrites a change's description: its path, method and the fields that carry it. */
    description: { path: RegExp; method: "PATCH" | "PUT"; fields: string[] };
    startsPipeline?: string;
    /** The field of a pipeline start's answer that is the run's number; `id` when absent. */
    startedRun?: string;
    retryNamesRun: boolean;
    /** A write that sends a comment, a reply or a review on a change, kept so its own words never wake it. */
    commentWrite?: RegExp;
    numberedProject?: { path: RegExp; hint: string };
  }
> = {
  github: {
    opensChange: "pulls",
    // GitHub's issues route is an alias for a pull request's description.
    description: { path: /^(?:pulls|issues)\/(\d+)$/, method: "PATCH", fields: ["body"] },
    retryNamesRun: false,
    commentWrite:
      /^(?:issues\/\d+\/comments|pulls\/\d+\/comments(?:\/\d+\/replies)?|pulls\/\d+\/reviews)$/,
  },
  gitlab: {
    opensChange: "merge_requests",
    // GitLab's issues are their own, never a merge request's description.
    description: { path: /^merge_requests\/(\d+)$/, method: "PUT", fields: ["description"] },
    startsPipeline: "pipeline",
    retryNamesRun: true,
    numberedProject: {
      path: /^\/projects\/\d+(?:\/|$)/,
      hint: "name it by its URL-encoded path instead",
    },
  },
  bitbucket: {
    opensChange: "pullrequests",
    // Bitbucket keeps a pull request's description in `description` and its `summary`.
    description: {
      path: /^pullrequests\/(\d+)$/,
      method: "PUT",
      fields: ["description", "summary"],
    },
    // Bitbucket offers no rerun: a run is a new pipeline, numbered by its build number.
    startsPipeline: "pipelines",
    startedRun: "build_number",
    retryNamesRun: false,
    commentWrite: /^pullrequests\/\d+\/comments$/,
    numberedProject: {
      path: /^\/repositories\/(?:%7B|\{)/i,
      // i18n-exempt: served to the crewmate in the kept ask's answer
      hint: "name it by its workspace and repository slugs instead of an id in braces",
    },
  },
  // Data Center runs no pipelines of its own; its paths name their API first.
  "bitbucket-data-center": {
    opensChange: "api/pull-requests",
    description: { path: /^api\/pull-requests\/(\d+)$/, method: "PUT", fields: ["description"] },
    retryNamesRun: false,
    commentWrite: /^api\/pull-requests\/\d+\/comments$/,
  },
};

/** The integration a write through the captain's sign-in goes through, as the person names it. */
function integrationName(forge: Forge): string {
  const facts = changeHostOf(forge.kind);
  return facts.publicHostIsServerRow || (forge.host && forge.host !== facts.publicHost)
    ? INTEGRATION_KIND_NAMES[facts.serverIntegration]
    : INTEGRATION_KIND_NAMES[facts.kind];
}

/**
 * A start or rerun of a run on the task's own project: a workflow dispatch
 * or a run or job rerun on GitHub, a pipeline start, a pipeline or job
 * retry or a manual job's play on GitLab. A task that only answers sends
 * these at once (INF-729).
 */
function startsRun(forge: Forge, route: ApiRoute): boolean {
  if (!route.own || route.method !== "POST") return false;
  const rest = route.rest.split("/").map(decodeURIComponent).join("/");
  return isDispatch(forge, rest) || isPipelineStart(forge, rest) || route.rerun;
}

function restOf(route: ApiRoute): string {
  return route.rest.split("/").map(decodeURIComponent).join("/");
}

function isRunNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/** A workflow's dispatched runs before a dispatch, and the ref it names (`dispatchBaseline`). */
type DispatchBaseline = { ids: Set<number>; ref: string };

function objectOf(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function responseObject(response: ForgeApiResponse): Record<string, unknown> {
  return response.body ? objectOf(JSON.parse(response.body)) : {};
}

function messageOf(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}
