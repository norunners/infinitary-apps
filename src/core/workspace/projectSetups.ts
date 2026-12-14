import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import type { Card, CardAnswer } from "@shared/cards";
import { FIRSTMATE_CARD_META } from "@shared/cards";
import { COMPUTER, HERE } from "@shared/deviceNames";
import { type DeviceView, deviceTakesWork } from "@shared/devices";
import type { FmEvent } from "@shared/events";
import { cardWordsMark, englishOf, type Said, said, saidMark, saidPart } from "@shared/i18n/said";
import { AUTOMATIC_COMPUTER, AUTOMATIC_WORD } from "@shared/placement";
import {
  type BatchProjectSetupProposal,
  batchSetupField,
  SETUP_CARD_FIELDS as FIELDS,
  type ProjectSetupBatchItemOffer,
  type ProjectSetupBatchOffer,
  type ProjectSetupOffer,
  type ProjectSetupRowOutcome,
  projectSetupBatchOfferSchema,
  projectSetupOfferSchema,
  projectSetupProposalSchema,
  type SingleProjectSetupProposal,
  setupSettingsWords,
  SETUP_CARD_WORDS as WORDS,
  workTitleText,
} from "@shared/projectSetup";
import type { RepoSetupCheck } from "@shared/repos";
import {
  BATCH_HOST_REFUSAL,
  BATCHES_OFF_REFUSAL,
  deliveryChoices,
  type FolderOffer,
  opensPullRequest,
  type RepoDelivery,
  type RepoPolicyPatch,
  type RepoSetupSpec,
  type RepoView,
  RUNS_ON_THIS_MAC,
  repoDeliverySchema,
  runsHereOnly,
} from "@shared/repos";
import { type Rigor, rigorSchema } from "@shared/rigor";
import { signInPlace } from "@shared/signIns";
import { AUTONOMY_WORDS, PROJECT_DELIVERY_WORDS, RIGOR_WORDS } from "@shared/vocabulary";
import { resolveTakingWork } from "@shared/workComputer";
import type { CoreDispatch } from "../dispatcher";
import { renderSignInRefusal, SignInRequiredError } from "../forge";
import { escapeCardText } from "../orchestrator/cardText";
import type { WakeFacts } from "../orchestrator/wakes";
import { type LocatedProject, locateProject } from "./projectLocator";
import type { RepoRegistry } from "./repoRegistry";

/**
 * Adding a project (or a batch of 2 to 24 projects) Firstmate proposed
 * (docs/fleet.md, "Asking the first mate to add a project"; design skill
 * `components/projects/SetupCard`; captain's direction A on FI3-1531 and
 * INF-9424 part 1): `app_change project-setup`, from any wake, reaches
 * `propose`, which checks every request without writing anything and puts up
 * one card the app writes from what it checked. Only the captain's click on
 * its Start / Add project / Add projects button (a host effect, which no body script
 * or agent can run) sets up each ticked project, through the same dispatcher
 * Settings uses, as the captain: the setup, then its settings, all before the
 * Firstmate hears once. Explicit Not now declines and tells the Firstmate
 * once. The minus keeps the offer pending without a setup outcome.
 */

export type ProjectSetupFacts = Extract<WakeFacts, { kind: "project-setup" }>;

export type ProjectSetupsOptions = {
  repos: Pick<RepoRegistry, "check" | "batchesOffered" | "list">;
  /** Every device on the list; the card offers the computers that run work. */
  devices: () => readonly DeviceView[];
  raiseCard: (card: Omit<Card, "author" | "priority" | "status" | "createdAt">) => void;
  /** Tells the Firstmate how the captain answered, once. */
  tell: (facts: ProjectSetupFacts) => void;
  broadcast: (event: FmEvent) => void;
  /** The folder a relative or `~` path reads from; os.homedir() unless a test names one. */
  home?: string;
};

function specKey(spec: RepoSetupSpec): string {
  return spec.kind === "clone"
    ? `clone:${spec.origin.trim()}`
    : spec.kind === "init"
      ? `init:${spec.name.trim()}`
      : `adopt:${resolve(spec.path)}`;
}

/** Stable per-project token used to key a batch card's checkbox and setting controls. */
export function setupRowToken(spec: RepoSetupSpec): string {
  return createHash("sha256").update(specKey(spec)).digest("hex").slice(0, 12);
}

/** The card's id for one project: asking again for it revises the one card. */
export function setupCardId(spec: RepoSetupSpec): string {
  return `card-project-setup-${setupRowToken(spec)}`;
}

/** The card's id for a batch of projects: asking again for the same set revises the one card. */
export function batchSetupCardId(specs: readonly RepoSetupSpec[]): string {
  const canonical = specs.map(specKey).sort().join("\n");
  return `card-project-setup-batch-${createHash("sha256").update(canonical).digest("hex").slice(0, 12)}`;
}

type RowAsks = Pick<SingleProjectSetupProposal, "delivery" | "autonomy" | "rigor" | "runsOn">;

type ResolvedSetupChoice = {
  name: string;
  spec: RepoSetupSpec;
  delivery: RepoDelivery;
  autonomy: boolean;
  rigor: Rigor;
  runsOn: string | null;
};

type WaitingProjectSetup = {
  host: string;
  key: string;
  choice: ResolvedSetupChoice;
  work?: string;
  dropped?: true;
  batchKey?: string;
};

const NOT_READY_REASON = "the app was not ready to add projects yet.";

export class ProjectSetups {
  private dispatch: CoreDispatch | undefined;
  /**
   * Setups that failed only because the host was not signed in (issue #613):
   * kept by spec key with the captain's chosen settings and `work`, retried
   * once when that host's sign-in becomes ready, and cleared on decline or a
   * superseding setup attempt.
   */
  private readonly waitingForSignIn = new Map<string, WaitingProjectSetup>();

  constructor(private readonly options: ProjectSetupsOptions) {}

  /** The core's dispatcher, which the setup runs through as Settings' does. */
  bindDispatch(dispatch: CoreDispatch): void {
    this.dispatch = dispatch;
  }

  /**
   * The Firstmate's proposal (single or 2-24 batch): checked without writing
   * anything, and put on one card, or refused in words. Projects already on
   * the list get no card and are named instead.
   */
  async propose(raw: unknown): Promise<{ text: string; cardId?: string }> {
    const parsed = projectSetupProposalSchema.parse(raw);
    const home = this.options.home ?? homedir();
    if (parsed.kind === "batch") {
      return this.proposeBatch(parsed, home);
    }
    const { delivery, autonomy, rigor, runsOn: runsOnAsk, work, ...asked } = parsed;
    // A relative path reads from the home folder, as the captain would say it
    // (docs/fleet.md, "A folder that is not there").
    const spec: RepoSetupSpec =
      asked.kind === "adopt"
        ? { ...asked, path: resolve(home, expandHome(asked.path, home)) }
        : asked;
    if (spec.kind === "adopt" && !isFolder(spec.path))
      throw new Error(this.missingFolder(spec.path, home));
    const checked = await this.options.repos.check(spec);
    if ("existing" in checked) {
      if (checked.existing.kind === "personal")
        throw new Error("Your personal workspace is already managed and cannot be added here.");
      return {
        text: `${checked.existing.name} is already one of the captain's projects (repo_id ${checked.existing.id}), so no setup card went up. To put it in another project, use project-move.`,
      };
    }
    return this.raise(spec, checked, { delivery, autonomy, rigor, runsOn: runsOnAsk, work });
  }

  private async proposeBatch(
    proposal: BatchProjectSetupProposal,
    home: string,
  ): Promise<{ text: string; cardId?: string }> {
    const already: { name: string; repoId: string }[] = [];
    const refusals: string[] = [];
    const pending: {
      row: BatchSetupRow;
      asks: RowAsks;
    }[] = [];
    const seenSpecs = new Set<string>();
    const seenKeys = new Map<string, string>();
    for (const entry of proposal.projects) {
      const { delivery, autonomy, rigor, runsOn: runsOnAsk, note, ...asked } = entry;
      const label = entryLabel(asked);
      const spec: RepoSetupSpec =
        asked.kind === "adopt"
          ? { ...asked, path: resolve(home, expandHome(asked.path, home)) }
          : asked;
      if (spec.kind === "adopt" && !isFolder(spec.path)) {
        refusals.push(`${label}: ${this.missingFolder(spec.path, home)}`);
        continue;
      }
      let checked: Awaited<ReturnType<ProjectSetupsOptions["repos"]["check"]>>;
      try {
        checked = await this.options.repos.check(spec);
      } catch (error) {
        refusals.push(`${label}: ${errorText(error)}`);
        continue;
      }
      if ("existing" in checked) {
        if (checked.existing.kind === "personal") {
          refusals.push(
            // i18n-exempt: tool answer served to the first mate, not shown to a person
            `${label}: Your personal workspace is already managed and cannot be added here.`,
          );
          continue;
        }
        already.push({ name: checked.existing.name, repoId: checked.existing.id });
        continue;
      }
      const key = specKey(spec);
      if (seenSpecs.has(key)) {
        // i18n-exempt: tool answer served to the first mate, not shown to a person
        refusals.push(`${label}: This project is listed more than once in the same batch.`);
        continue;
      }
      seenSpecs.add(key);
      if (checked.key) {
        const previous = seenKeys.get(checked.key);
        if (previous) {
          refusals.push(
            // i18n-exempt: tool answer served to the first mate, not shown to a person
            `${label}: Task key ${checked.key} is already used by ${previous} in this batch.`,
          );
          continue;
        }
        seenKeys.set(checked.key, checked.name);
      }
      let built: { item: ProjectSetupBatchItemOffer; computers: DeviceView[] };
      try {
        built = this.buildItemOffer(spec, checked, {
          delivery,
          autonomy,
          rigor,
          runsOn: runsOnAsk,
        });
      } catch (error) {
        refusals.push(`${label}: ${errorText(error)}`);
        continue;
      }
      pending.push({
        row: { item: built.item, checked, ...(note ? { note } : {}) },
        asks: { delivery, autonomy, rigor, runsOn: runsOnAsk },
      });
    }
    if (refusals.length > 0) {
      throw new Error(refusals.join("\n"));
    }
    const alreadyList = already
      .map((entry) => `${entry.name} (repo_id ${entry.repoId})`)
      .join(", ");
    if (pending.length === 0) {
      return {
        // i18n-exempt: tool answer served to the first mate, not shown to a person
        text: `All proposed projects are already on the captain's list, so no setup card went up: ${alreadyList}. To put one in another project, use project-move.`,
      };
    }
    if (pending.length === 1) {
      const only = pending[0];
      if (!only) return { text: "" };
      const raised = this.raise(only.row.item.setup, only.row.checked, {
        ...only.asks,
        work: proposal.work,
      });
      if (already.length === 0) return raised;
      return {
        cardId: raised.cardId,
        // i18n-exempt: tool answer served to the first mate, not shown to a person
        text: `Already on the captain's list (left off the card): ${alreadyList}. ${raised.text}`,
      };
    }
    const offer: ProjectSetupBatchOffer = {
      kind: "batch",
      items: pending.map((entry) => entry.row.item),
      ...(proposal.work ? { work: proposal.work } : {}),
    };
    const cardId = batchSetupCardId(offer.items.map((item) => item.setup));
    const allComputers = this.options.devices().filter(deviceTakesWork);
    this.options.raiseCard(
      batchSetupCard(
        cardId,
        offer,
        pending.map((entry) => entry.row),
        allComputers,
      ),
    );
    const alreadyPrefix =
      already.length > 0
        ? // i18n-exempt: tool answer served to the first mate, not shown to a person
          `Already on the captain's list (left off the card): ${alreadyList}. `
        : "";
    return {
      cardId,
      // i18n-exempt: tool answer served to the first mate, not shown to a person
      text: `${alreadyPrefix}The captain's batch setup card for ${offer.items.length} projects is up (${cardId}): every row arrives ticked and opens to its settings, with your suggestions selected. Nothing is added until they click ${WORDS.addBatch()} there, and you hear once how every row ended; start work that needs them only once they have been added. Say nothing more about it now.`,
    };
  }

  /**
   * A folder the captain dropped on the main message box (docs/composer.md,
   * "Files"): its setup card with today's defaults, or the project it already
   * is. The first mate never asked, so it hears nothing of the answer.
   */
  async offerFolder(path: string): Promise<FolderOffer> {
    const spec: RepoSetupSpec = { kind: "adopt", path: resolve(path) };
    const checked = await this.options.repos.check(spec);
    if ("existing" in checked) {
      if (checked.existing.kind === "personal")
        throw new Error("Your personal workspace is already managed and cannot be added here.");
      return { kind: "already", name: checked.existing.name };
    }
    const { cardId } = this.raise(spec, checked, {}, true);
    return { kind: "card", cardId };
  }

  private buildItemOffer(
    spec: RepoSetupSpec,
    checked: CheckedProjectSetup,
    asks: RowAsks,
  ): { item: ProjectSetupBatchItemOffer; computers: DeviceView[] } {
    const { delivery, autonomy, rigor, runsOn: runsOnAsk } = asks;
    if (opensPullRequest(delivery) && !checked.origin)
      throw new Error(
        "This project is kept on this computer. Use Local merge until it lives somewhere else.",
      );
    if (delivery && !deliveryChoices(checked.host, true).includes(delivery))
      throw new Error(BATCH_HOST_REFUSAL);
    if (delivery === "queue-pr" && !this.options.repos.batchesOffered())
      throw new Error(BATCHES_OFF_REFUSAL);
    const listed = runsHereOnly({ kind: "project", origin: checked.origin })
      ? []
      : this.options.devices();
    const computers = listed.filter(deviceTakesWork);
    if (runsOnAsk && !checked.origin)
      throw new Error(
        `${checked.name} would be kept on ${HERE.this} only, so its tasks run there. Pass runsOn null.`,
      );
    const resolved = runsOnAsk ? resolveTakingWork(runsOnAsk, listed) : runsOnAsk;
    const runsOn = resolved === RUNS_ON_THIS_MAC ? null : resolved;
    const item: ProjectSetupBatchItemOffer = {
      token: setupRowToken(spec),
      name: checked.name,
      setup: spec,
      // A folder a removed project left is linked whichever way it comes,
      // so it offers no fresh clone beside it (docs/fleet.md, "Adding a
      // removed project back").
      ...(spec.kind === "adopt" && checked.origin && !checked.leftFolder
        ? // A clone picked instead keeps the name and task key the card shows.
          {
            clone: {
              kind: "clone" as const,
              origin: checked.origin,
              name: checked.name,
              ...(checked.key ? { key: checked.key } : {}),
              ...(checked.project ? { project: checked.project.key } : {}),
            },
          }
        : {}),
      proposed: {
        delivery: delivery ?? (checked.origin ? "direct-pr" : "local-only"),
        autonomy: autonomy ?? false,
        rigor: rigor ?? "standard",
        runsOn: runsOn === undefined ? (checked.origin ? AUTOMATIC_COMPUTER : null) : runsOn,
      },
    };
    return { item, computers };
  }

  private raise(
    spec: RepoSetupSpec,
    checked: CheckedProjectSetup,
    asks: Pick<SingleProjectSetupProposal, "delivery" | "autonomy" | "rigor" | "runsOn" | "work">,
    dropped = false,
  ): { text: string; cardId: string } {
    const { item, computers } = this.buildItemOffer(spec, checked, asks);
    const { token: _token, ...singleItem } = item;
    const offer: ProjectSetupOffer = {
      ...singleItem,
      ...(asks.work ? { work: asks.work } : {}),
      ...(dropped ? { dropped: true as const } : {}),
    };
    const cardId = setupCardId(spec);
    this.options.raiseCard(setupCard(cardId, offer, checked, computers));
    const actionLabel = offer.work ? WORDS.start() : checked.project ? WORDS.addInto : WORDS.add;
    return {
      cardId,
      text: `The captain's setup card for ${offer.name} is up (${cardId}): where it comes from, how it lands, and its settings, with your suggestions selected. Nothing is added until they click ${actionLabel} there, and you hear once how they answered; start work that needs it only once they have added it. Say nothing more about it now.`,
    };
  }

  /** The captain's Start / Add project / Add projects: sets up each ticked row, then the Firstmate hears once. */
  async add(arg: string | undefined, answers?: readonly CardAnswer[]): Promise<void> {
    const parsed = readOffer(arg);
    if (!parsed) return;
    if (parsed.kind === "batch") {
      await this.addBatch(parsed.offer, answers);
      return;
    }
    await this.addSingle(parsed.offer, answers);
  }

  private async addSingle(
    offer: ProjectSetupOffer,
    answers?: readonly CardAnswer[],
  ): Promise<void> {
    this.clearWaiting(offer);
    const dispatch = this.dispatch;
    if (!dispatch) {
      this.couldNotAdd(offer, NOT_READY_REASON);
      return;
    }
    const choice = resolveSetupChoice(offer, (field) => pickAnswer(answers, field));
    const outcome = await this.runChoice(dispatch, choice, {
      retainOnSignIn: {
        ...(offer.work ? { work: offer.work } : {}),
        ...(offer.dropped ? { dropped: true as const } : {}),
      },
    });
    this.tellSingleOutcome(offer, outcome);
  }

  private async addBatch(
    offer: ProjectSetupBatchOffer,
    answers?: readonly CardAnswer[],
  ): Promise<void> {
    for (const item of offer.items) this.clearWaiting(item);
    const includeAnswer = answers?.find((answer) => answer.name === FIELDS.include);
    const ticked = includeAnswer
      ? new Set(includeAnswer.values)
      : new Set(offer.items.map((item) => item.token));
    const dispatch = this.dispatch;
    if (!dispatch) {
      const rows: ProjectSetupRowOutcome[] = offer.items.map((item) => {
        if (!ticked.has(item.token)) return { outcome: "not-ticked", name: item.name };
        this.broadcastAddFailure(item.name, NOT_READY_REASON);
        return { outcome: "failed", name: item.name, reason: NOT_READY_REASON };
      });
      this.options.tell({
        kind: "project-setup",
        outcome: "batch",
        rows,
        ...(offer.work ? { work: offer.work } : {}),
      });
      return;
    }
    const batchKey = batchSetupCardId(offer.items.map((item) => item.setup));
    const rows: ProjectSetupRowOutcome[] = [];
    for (const item of offer.items) {
      if (!ticked.has(item.token)) {
        rows.push({ outcome: "not-ticked", name: item.name });
        continue;
      }
      const choice = resolveSetupChoice(item, (field) =>
        pickAnswer(answers, batchSetupField(item.token, field)),
      );
      const outcome = await this.runChoice(dispatch, choice, {
        retainOnSignIn: {
          ...(offer.work ? { work: offer.work } : {}),
          batchKey,
        },
      });
      rows.push(outcome);
    }
    this.options.tell({
      kind: "project-setup",
      outcome: "batch",
      rows,
      ...(offer.work ? { work: offer.work } : {}),
    });
  }

  /**
   * Retry once every project-setup clone that failed with Not signed in to
   * `host`, preserving the captain's chosen settings and `work`, then wake the
   * first mate with the usual `project-setup` outcome. Returns how many
   * waiting setups were resumed.
   */
  async resumeAfterSignIn(host: string): Promise<number> {
    const matched = [...this.waitingForSignIn.values()].filter((entry) => entry.host === host);
    if (matched.length === 0) return 0;
    for (const entry of matched) this.waitingForSignIn.delete(entry.key);
    const dispatch = this.dispatch;
    if (!dispatch) {
      for (const entry of matched) {
        this.broadcastAddFailure(entry.choice.name, NOT_READY_REASON);
        if (!entry.dropped) {
          this.options.tell({
            kind: "project-setup",
            outcome: "failed",
            name: entry.choice.name,
            reason: NOT_READY_REASON,
          });
        }
      }
      return matched.length;
    }
    const results: {
      entry: WaitingProjectSetup;
      outcome: Exclude<ProjectSetupRowOutcome, { outcome: "not-ticked" }>;
    }[] = [];
    for (const entry of matched) {
      // If the captain added this repository another way in the meantime (such as
      // linking its local folder), drop the waiting clone with no retry or wake.
      const checked = await this.options.repos.check(entry.choice.spec).catch(() => undefined);
      if (checked && "existing" in checked) continue;
      const outcome = await this.runChoice(dispatch, entry.choice, {});
      results.push({ entry, outcome });
    }
    const batchGroups = new Map<
      string,
      { work?: string; rows: Exclude<ProjectSetupRowOutcome, { outcome: "not-ticked" }>[] }
    >();
    const singles: typeof results = [];
    for (const result of results) {
      const key = result.entry.batchKey;
      if (key) {
        const group = batchGroups.get(key) ?? {
          ...(result.entry.work ? { work: result.entry.work } : {}),
          rows: [],
        };
        group.rows.push(result.outcome);
        batchGroups.set(key, group);
      } else {
        singles.push(result);
      }
    }
    for (const { entry, outcome } of singles) {
      this.tellSingleOutcome(entry, outcome);
    }
    for (const group of batchGroups.values()) {
      if (group.rows.length === 1 && group.rows[0]) {
        this.tellSingleOutcome({ work: group.work }, group.rows[0]);
      } else if (group.rows.length > 1) {
        this.options.tell({
          kind: "project-setup",
          outcome: "batch",
          rows: group.rows,
          ...(group.work ? { work: group.work } : {}),
        });
      }
    }
    return results.length;
  }

  private clearWaiting(item: Pick<ProjectSetupOffer, "setup" | "clone">): void {
    this.waitingForSignIn.delete(specKey(item.setup));
    if (item.clone) this.waitingForSignIn.delete(specKey(item.clone));
  }

  private tellSingleOutcome(
    offer: { work?: string; dropped?: true },
    outcome: Exclude<ProjectSetupRowOutcome, { outcome: "not-ticked" }>,
  ): void {
    if (outcome.outcome === "failed") {
      this.tell(offer, {
        kind: "project-setup",
        outcome: "failed",
        name: outcome.name,
        reason: outcome.reason,
      });
      return;
    }
    if (outcome.outcome === "already") {
      this.tell(offer, {
        kind: "project-setup",
        outcome: "already",
        name: outcome.name,
        repoId: outcome.repoId,
        ...(offer.work ? { work: offer.work } : {}),
      });
      return;
    }
    this.tell(offer, {
      kind: "project-setup",
      outcome: "added",
      name: outcome.name,
      repoId: outcome.repoId,
      settings: outcome.settings,
      ...(outcome.reason ? { reason: outcome.reason } : {}),
      ...(offer.work ? { work: offer.work } : {}),
    });
  }

  private async runChoice(
    dispatch: CoreDispatch,
    choice: ResolvedSetupChoice,
    options: { retainOnSignIn?: { work?: string; dropped?: true; batchKey?: string } },
  ): Promise<Exclude<ProjectSetupRowOutcome, { outcome: "not-ticked" }>> {
    const key = specKey(choice.spec);
    this.waitingForSignIn.delete(key);
    let repo: RepoView;
    try {
      const result = await dispatch("inf:repos:setup", [choice.spec]);
      if (!result.created) {
        return { outcome: "already", name: result.repo.name, repoId: result.repo.id };
      }
      repo = result.repo;
    } catch (error) {
      const refusal = error instanceof SignInRequiredError ? error.refusal : undefined;
      if (refusal && options.retainOnSignIn) {
        this.waitingForSignIn.set(key, {
          host: refusal.host,
          key,
          choice,
          ...options.retainOnSignIn,
        });
      }
      const text = refusal?.text ?? errorText(error);
      this.broadcastAddFailure(choice.name, text);
      return {
        outcome: "failed",
        name: choice.name,
        reason: refusal ? renderSignInRefusal(refusal) : text,
      };
    }
    const patch: Partial<RepoPolicyPatch> = {
      ...(choice.delivery !== repo.delivery ? { delivery: choice.delivery } : {}),
      ...(choice.autonomy !== repo.autonomy ? { autonomy: choice.autonomy } : {}),
      ...(choice.rigor !== repo.rigor ? { rigor: choice.rigor } : {}),
    };
    const unsaved: string[] = [];
    if (Object.keys(patch).length > 0) {
      try {
        repo = await dispatch("inf:repos:configure", [repo.id, patch as RepoPolicyPatch]);
      } catch (error) {
        unsaved.push(errorText(error));
      }
    }
    if (choice.runsOn !== repo.runsOn && runsHereOnly(repo) === null) {
      try {
        repo = await dispatch("inf:devices:runs-on", [repo.id, choice.runsOn]);
      } catch (error) {
        unsaved.push(errorText(error));
      }
    }
    return {
      outcome: "added",
      name: repo.name,
      repoId: repo.id,
      settings: setupSettingsWords(repo, this.options.devices()),
      ...(unsaved.length > 0
        ? { reason: `These settings could not be saved: ${unsaved.join(" ")}` }
        : {}),
    };
  }

  /** The captain's explicit Not now; putting the card aside never calls this. */
  decline(arg: string | undefined): void {
    const parsed = readOffer(arg);
    if (!parsed) return;
    if (parsed.kind === "batch") {
      for (const item of parsed.offer.items) this.clearWaiting(item);
      const first = parsed.offer.items[0];
      if (!first) return;
      this.options.tell({
        kind: "project-setup",
        outcome: "not-now",
        name: first.name,
        names: parsed.offer.items.map((item) => item.name),
      });
      return;
    }
    this.clearWaiting(parsed.offer);
    this.tell(parsed.offer, {
      kind: "project-setup",
      outcome: "not-now",
      name: parsed.offer.name,
    });
  }

  /** Tells the first mate how the captain answered a card it asked for; a dropped folder's it never asked. */
  private tell(offer: { dropped?: true }, facts: ProjectSetupFacts): void {
    if (!offer.dropped) this.options.tell(facts);
  }

  /**
   * The refusal of a folder that is not there: the folders the locator finds
   * for its last part, and the card to ask the captain on (docs/fleet.md,
   * "A folder that is not there").
   */
  private missingFolder(path: string, home: string): string {
    const managed = this.options.repos
      .list()
      .map((repo) => ({ id: repo.id, name: repo.name, path: repo.path }));
    return missingFolderWords(path, locateProject(basename(path), { managed, home }));
  }

  private broadcastAddFailure(name: string, text: string): void {
    this.options.broadcast({
      type: "firstmate_note",
      text: `Could not add ${name}: ${text}`,
    });
  }

  private couldNotAdd(offer: ProjectSetupOffer, error: unknown): void {
    const refusal = error instanceof SignInRequiredError ? error.refusal : undefined;
    const text = refusal?.text ?? errorText(error);
    this.broadcastAddFailure(offer.name, text);
    this.tell(offer, {
      kind: "project-setup",
      outcome: "failed",
      name: offer.name,
      reason: refusal ? renderSignInRefusal(refusal) : text,
    });
  }
}

type ParsedOffer =
  | { kind: "single"; offer: ProjectSetupOffer }
  | { kind: "batch"; offer: ProjectSetupBatchOffer };

function readOffer(arg: string | undefined): ParsedOffer | undefined {
  if (!arg) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(arg);
  } catch {
    return undefined;
  }
  const batch = projectSetupBatchOfferSchema.safeParse(parsed);
  if (batch.success) return { kind: "batch", offer: batch.data };
  const single = projectSetupOfferSchema.safeParse(parsed);
  if (single.success) return { kind: "single", offer: single.data };
  return undefined;
}

function resolveSetupChoice(
  item: Pick<ProjectSetupOffer, "name" | "setup" | "clone" | "proposed">,
  pick: (field: Exclude<(typeof FIELDS)[keyof typeof FIELDS], "include">) => string | undefined,
): ResolvedSetupChoice {
  const spec = pick(FIELDS.landing) === "clone" && item.clone ? item.clone : item.setup;
  const delivery =
    repoDeliverySchema.safeParse(pick(FIELDS.delivery)).data ?? item.proposed.delivery;
  const rigor = rigorSchema.safeParse(pick(FIELDS.care)).data ?? item.proposed.rigor;
  const asks = pick(FIELDS.autonomy);
  const autonomy = asks === "merges" ? true : asks === "asks" ? false : item.proposed.autonomy;
  const where = pick(FIELDS.runsOn);
  const runsOn =
    where === undefined ? item.proposed.runsOn : where === RUNS_ON_THIS_MAC ? null : where;
  return { name: item.name, spec, delivery, autonomy, rigor, runsOn };
}

function pickAnswer(answers: readonly CardAnswer[] | undefined, name: string): string | undefined {
  return answers?.find((answer) => answer.name === name)?.values[0];
}

function entryLabel(entry: RepoSetupSpec): string {
  if (entry.kind === "init") return entry.name;
  if (entry.kind === "clone") return entry.name ?? entry.origin;
  return entry.name ?? entry.path;
}

function expandHome(path: string, home: string): string {
  return path === "~" ? home : path.startsWith("~/") ? join(home, path.slice(2)) : path;
}

// i18n-exempt: a tool answer served to the first mate, not shown to a person
const CHOOSE_FOLDER_WORDS =
  "a Choose folder action (effect kind open, target projects, folder true), which opens the system's folder picker on the captain's computer and adds the folder they pick as a project";

// i18n-exempt: a tool answer served to the first mate, not shown to a person
const missingFolderWords = (path: string, found: readonly LocatedProject[]): string =>
  found.length === 0
    ? `No folder exists at ${path}, and no folder with a similar name was found. Ask the captain on one decision card with ${CHOOSE_FOLDER_WORDS}.`
    : [
        `No folder exists at ${path}. These folders have a similar name:`,
        ...found.map(
          (folder) =>
            `- ${folder.path}${folder.repoId ? ` (already one of the captain's projects, repo_id ${folder.repoId})` : ""}`,
        ),
        `Ask the captain on one decision card: offer each folder they may have meant as an action, and ${CHOOSE_FOLDER_WORDS}. Propose the folder they choose with project-setup.`,
      ].join("\n");

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export type CheckedProjectSetup = Exclude<RepoSetupCheck, { existing: RepoView }>;

export type BatchSetupRow = {
  item: ProjectSetupBatchItemOffer;
  checked: CheckedProjectSetup;
  note?: string;
};

type SettingField = Exclude<(typeof FIELDS)[keyof typeof FIELDS], "include">;

/** "pull requests" as an option's own words: "Pull requests". */
function leading(words: string): string {
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * One setting as a row, the way its row in Settings -> Projects reads: the
 * question at the start of the line, its control at the end, a hairline above.
 */
function row(legend: string, control: string, optionsOnly = true): string {
  return `<fieldset${optionsOnly ? " data-inf-options-only" : ""} style="display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); flex-wrap: wrap; margin: 0; padding: var(--space-2) 0; border: none; border-top: 1px solid var(--line-1); border-radius: 0"><legend style="float: inline-start; padding: 0">${escapeCardText(legend)}</legend>${control}</fieldset>`;
}

function radios(
  legend: string,
  name: string,
  options: readonly { value: string; label: string }[],
  checked: string,
): string {
  const labels = options
    .map(
      (option) =>
        `<label style="margin: 0"><input type="radio" name="${name}" value="${option.value}"${option.value === checked ? " checked" : ""}> ${escapeCardText(option.label)}</label>`,
    )
    .join("");
  return row(legend, `<div class="inf-row" style="gap: var(--space-4)">${labels}</div>`);
}

function fact(key: string, value: string, mono = false): string {
  return `<div class="inf-fact"><span class="inf-fact-k">${escapeCardText(key)}</span><span class="inf-fact-v${mono ? " inf-mono" : ""}">${escapeCardText(value)}</span></div>`;
}

const NEW_PROJECT_LABEL = "A new project";
const STARTS_GIT_NOTE =
  "<p>It has no git yet, so adding it starts git in that folder with an empty first commit.</p>";

function setupFacts(
  offer: Pick<ProjectSetupOffer, "setup" | "clone">,
  checked: CheckedProjectSetup,
): string[] {
  const { setup } = offer;
  const left = checked.leftFolder;
  // A clone that finds the folder a removed project left links that folder,
  // so its card reads as a folder linked where it is.
  const folder = setup.kind === "adopt" ? setup.path : left;
  const where =
    folder !== undefined
      ? [
          fact("Folder", folder, true),
          ...(checked.origin ? [fact("From", checked.origin, true)] : []),
          ...(offer.clone ? [] : [fact(`On ${HERE.this}`, "Linked where it is")]),
        ]
      : setup.kind === "clone"
        ? [
            fact("From", setup.origin, true),
            fact(`On ${HERE.this}`, "Cloned into your projects folder"),
          ]
        : [
            fact("From", NEW_PROJECT_LABEL),
            fact(`On ${HERE.this}`, "Started in your projects folder"),
          ];
  // The project it joins (INF-4220), or the key Firstmate asked for, as the
  // check normalized it; neither, and the app derives a key.
  const into = checked.project;
  return into
    ? [...where, fact(WORDS.project, WORDS.projectFact(into.name, into.key))]
    : checked.key
      ? [...where, fact(WORDS.key, checked.key, true)]
      : where;
}

function settingRows(
  offer: Pick<ProjectSetupOffer, "clone" | "proposed">,
  checked: CheckedProjectSetup,
  computers: readonly DeviceView[],
  fieldName: (field: SettingField) => string,
): string[] {
  const { proposed } = offer;
  const landing = offer.clone
    ? radios(
        WORDS.landing,
        fieldName(FIELDS.landing),
        [
          { value: "link", label: WORDS.link },
          { value: "clone", label: WORDS.clone },
        ],
        "link",
      )
    : "";
  const option = (device: DeviceView) =>
    `<option value="${escapeCardText(device.id)}"${device.id === proposed.runsOn ? " selected" : ""}>${escapeCardText(signInPlace({ ...device, onThisMac: device.onThisMac ?? false }).label)}</option>`;
  const macs = computers.filter((device) => !device.onThisMac);
  const users = computers.filter((device) => device.onThisMac);
  const runsOn = checked.origin
    ? row(
        WORDS.runsOn,
        `<select name="${fieldName(FIELDS.runsOn)}" aria-label="${WORDS.runsOn}" data-inf-options-only><option value="${AUTOMATIC_COMPUTER}"${proposed.runsOn === AUTOMATIC_COMPUTER ? " selected" : ""}>${AUTOMATIC_WORD}</option><option value="${RUNS_ON_THIS_MAC}"${proposed.runsOn === null ? " selected" : ""}>${HERE.This}</option>${macs.length > 0 ? `<optgroup label="Your ${COMPUTER.many}">${macs.map(option).join("")}</optgroup>` : ""}${users.length > 0 ? `<optgroup label="As another user">${users.map(option).join("")}</optgroup>` : ""}</select>`,
        false,
      )
    : "";
  // The approved sketch's order: where it runs first, then its row's settings.
  return [
    landing,
    runsOn,
    radios(
      WORDS.delivery,
      fieldName(FIELDS.delivery),
      (["direct-pr", "local-only"] as const)
        .filter((value) => checked.origin || value === "local-only")
        .map((value) => ({
          value,
          label: leading(PROJECT_DELIVERY_WORDS[value]),
        })),
      proposed.delivery,
    ),
    radios(
      WORDS.autonomy,
      fieldName(FIELDS.autonomy),
      [
        { value: "asks", label: AUTONOMY_WORDS.asksFirst },
        { value: "merges", label: AUTONOMY_WORDS.putsInItself },
      ],
      proposed.autonomy ? "merges" : "asks",
    ),
    radios(
      WORDS.care,
      fieldName(FIELDS.care),
      (["quick", "standard", "reviewed"] as const).map((value) => ({
        value,
        label: RIGOR_WORDS[value],
      })),
      proposed.rigor,
    ),
  ].filter(Boolean);
}

const DELIVERY_SAID = {
  "direct-pr": "projectsSetupDeliveryDirectPr",
  "queue-pr": "projectsSetupDeliveryQueuePr",
  "local-only": "projectsSetupDeliveryLocalOnly",
} as const;

const CARE_SAID = {
  quick: "recordCareQuick",
  standard: "recordCareDefault",
  reviewed: "recordCareCareful",
} as const;

function workTitleSaid(offer: ProjectSetupOffer, checked: CheckedProjectSetup): Said {
  const work = workTitleText(offer.work ?? "");
  if (checked.project) {
    return said("projectsSetupWorkTitleFolder", { work, name: checked.project.name });
  }
  if (offer.setup.kind === "init") {
    return said("projectsSetupWorkTitleNew", { work });
  }
  if (offer.setup.kind === "clone" && !checked.leftFolder) {
    return said("projectsSetupWorkTitleClone", { work, name: offer.name });
  }
  return said("projectsSetupWorkTitleFolder", { work, name: offer.name });
}

function workSuggestedSaid(proposed: ProjectSetupOffer["proposed"]): Said {
  return said("projectsSetupWorkSuggested", {
    delivery: saidPart(DELIVERY_SAID[proposed.delivery]),
    autonomy: saidPart(proposed.autonomy ? "recordMergingOnItsOwn" : "recordMergingAsksFirst"),
    care: saidPart(CARE_SAID[proposed.rigor]),
  });
}

/** Single-project setup card: leads with the work when `offer.work` is set (INF-9573 part 2). */
export function setupCard(
  id: string,
  offer: ProjectSetupOffer,
  checked: CheckedProjectSetup,
  computers: readonly DeviceView[],
): Omit<Card, "author" | "priority" | "status" | "createdAt"> {
  const left = checked.leftFolder;
  const into = checked.project;
  const facts = setupFacts(offer, checked);
  const startsGit = checked.startsGit ? STARTS_GIT_NOTE : "";
  const settings = settingRows(offer, checked, computers, (field) => field);
  const arg = JSON.stringify(offer);
  if (offer.work) {
    const titleSaid = workTitleSaid(offer, checked);
    const startSaid = said("projectsSetupWorkStart");
    const notNowSaid = said("projectsMoveNotNow");
    const leadSaid = into
      ? said("projectsSetupWorkLeadInto", {
          name: offer.name,
          project: into.name,
          key: into.key,
        })
      : said("projectsSetupWorkLead", { name: offer.name });
    const suggestedSaid = workSuggestedSaid(offer.proposed);
    return {
      id,
      title: englishOf(titleSaid),
      meta: FIRSTMATE_CARD_META,
      body: [
        `${cardWordsMark([titleSaid, startSaid, notNowSaid])}${saidMark(leadSaid, "p")}`,
        left ? saidMark(said("projectsSetupLeftFolder"), "p") : "",
        `<div class="inf-facts">${facts.join("")}</div>`,
        startsGit,
        `<details data-setup-settings style="margin-top: var(--space-3)"><summary style="cursor: pointer">${saidMark(suggestedSaid, "span")}</summary><div style="margin-top: var(--space-2); border-bottom: 1px solid var(--line-1)">${settings.join("")}</div></details>`,
      ]
        .filter(Boolean)
        .join("\n"),
      actions: [
        {
          id: "add",
          label: englishOf(startSaid),
          variant: "primary",
          default: true,
          effect: { kind: "host", op: "add-project", arg },
        },
        {
          id: "not-now",
          label: englishOf(notNowSaid),
          variant: "ghost",
          effect: { kind: "host", op: "decline-project", arg },
        },
      ],
    };
  }
  return {
    id,
    title: into ? WORDS.titleInto(offer.name, into.name) : WORDS.title(offer.name),
    meta: FIRSTMATE_CARD_META,
    body: [
      offer.dropped
        ? `<p>You dropped <b>${escapeCardText(offer.name)}</b> on the message box. Nothing changes until you click ${WORDS.add}.</p>`
        : into
          ? `<p>Your first mate asks to add the repository <b>${escapeCardText(offer.name)}</b> to your project <b>${escapeCardText(into.name)}</b>. Its tasks take the key ${escapeCardText(into.key)}. Nothing changes until you click ${WORDS.addInto}.</p>`
          : `<p>Your first mate asks to add <b>${escapeCardText(offer.name)}</b> to your projects. Nothing changes until you click ${WORDS.add}.</p>`,
      left ? saidMark(said("projectsSetupLeftFolder"), "p") : "",
      `<div class="inf-facts">${facts.join("")}</div>`,
      startsGit,
      `<div style="margin-top: var(--space-3); border-bottom: 1px solid var(--line-1)">${settings.join("")}</div>`,
    ]
      .filter(Boolean)
      .join("\n"),
    actions: [
      {
        id: "add",
        label: into ? WORDS.addInto : WORDS.add,
        variant: "primary",
        default: true,
        effect: { kind: "host", op: "add-project", arg },
      },
      {
        id: "not-now",
        label: WORDS.notNow,
        variant: "ghost",
        effect: { kind: "host", op: "decline-project", arg },
      },
    ],
  };
}

/** One compact source string shown beside a row on the batch setup card. */
function rowSource(item: ProjectSetupBatchItemOffer, checked: CheckedProjectSetup): string {
  if (item.setup.kind === "clone") return checked.leftFolder ?? item.setup.origin;
  if (item.setup.kind === "adopt") return checked.origin ?? item.setup.path;
  return NEW_PROJECT_LABEL;
}

/** Batch setup card for 2 to 24 proposed projects (INF-9424 part 1). */
export function batchSetupCard(
  id: string,
  offer: ProjectSetupBatchOffer,
  rows: readonly BatchSetupRow[],
  computers: readonly DeviceView[],
): Omit<Card, "author" | "priority" | "status" | "createdAt"> {
  const titleSaid = said("projectsSetupBatchTitle", { count: rows.length });
  const addSaid = said("projectsSetupBatchAdd");
  const notNowSaid = said("projectsMoveNotNow");
  const workText = offer.work ? `${offer.work}${/[.!?]$/.test(offer.work) ? "" : "."}` : undefined;
  const work = workText ? saidMark(said("projectsSetupBatchWork", { work: workText }), "p") : "";
  const renderedRows = rows
    .map(({ item, checked, note }, index) => {
      const source = rowSource(item, checked);
      const facts = setupFacts(item, checked);
      const startsGit = checked.startsGit ? STARTS_GIT_NOTE : "";
      const settings = settingRows(item, checked, computers, (field) =>
        batchSetupField(item.token, field),
      );
      const suggestedValues = [
        leading(PROJECT_DELIVERY_WORDS[item.proposed.delivery]),
        item.proposed.autonomy ? AUTONOMY_WORDS.putsInItself : AUTONOMY_WORDS.asksFirst,
        RIGOR_WORDS[item.proposed.rigor],
      ].join(" · ");
      return [
        `<div data-setup-row="${index}" data-setup-token="${item.token}" style="border-top: 1px solid var(--line-1); padding: var(--space-2) 0">`,
        `<div style="display: flex; align-items: flex-start; gap: var(--space-2)">`,
        `<input type="checkbox" id="setup-include-${item.token}" name="${FIELDS.include}" value="${item.token}" checked style="margin-top: 3px; flex: 0 0 auto">`,
        `<div style="flex: 1 1 auto; min-width: 0">`,
        `<label for="setup-include-${item.token}" style="display: flex; align-items: baseline; justify-content: space-between; gap: var(--space-2); flex-wrap: wrap; margin: 0; cursor: pointer">`,
        `<b>${escapeCardText(item.name)}</b>`,
        `<span class="inf-mono inf-muted" style="font-size: 11px; overflow-wrap: anywhere">${escapeCardText(source)}</span>`,
        `</label>`,
        note
          ? `<div class="inf-muted" style="font-size: 12px; margin-top: 2px">${escapeCardText(note)}</div>`
          : "",
        `<details style="margin-top: var(--space-1)">`,
        `<summary class="inf-muted" style="font-size: 12px; cursor: pointer"><span>${saidMark(said("projectsSetupBatchSuggested"), "span")}: ${escapeCardText(suggestedValues)}</span></summary>`,
        `<div style="margin-top: var(--space-2)">`,
        checked.leftFolder ? saidMark(said("projectsSetupLeftFolder"), "p") : "",
        `<div class="inf-facts">${facts.join("")}</div>`,
        startsGit,
        `<div style="margin-top: var(--space-2)">${settings.join("")}</div>`,
        `</div>`,
        `</details>`,
        `</div>`,
        `</div>`,
        `</div>`,
      ]
        .filter(Boolean)
        .join("");
    })
    .join("\n");
  const arg = JSON.stringify(offer);
  return {
    id,
    title: englishOf(titleSaid),
    meta: FIRSTMATE_CARD_META,
    body: [
      `${cardWordsMark([titleSaid, addSaid, notNowSaid])}${saidMark(said("projectsSetupBatchLead"), "p")}`,
      work,
      `<fieldset data-inf-options-only style="margin: var(--space-3) 0 0; padding: 0; border: none; border-bottom: 1px solid var(--line-1)"><legend style="position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap">${saidMark(said("projectsSetupBatchListLegend"), "span")}</legend>${renderedRows}</fieldset>`,
    ]
      .filter(Boolean)
      .join("\n"),
    actions: [
      {
        id: "add",
        label: englishOf(addSaid),
        variant: "primary",
        default: true,
        effect: { kind: "host", op: "add-project", arg },
      },
      {
        id: "not-now",
        label: englishOf(notNowSaid),
        variant: "ghost",
        effect: { kind: "host", op: "decline-project", arg },
      },
    ],
  };
}
