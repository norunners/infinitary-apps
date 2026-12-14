import type {
  PlacedSecretTakeAnswer,
  PlacedSecretUseAnswer,
  PlacedSecretUseInput,
} from "@shared/workSecrets";
import { secretAllowsWhere } from "./approvalCard";
import { SecretHandoffs } from "./handoffs";
import type { ProtectedSecrets } from "./protected";
import type { RecipientFacts } from "./recipient";
import { taskIntent, type UseRequesters } from "./requesters";
import {
  oneOperation,
  SECRET_REQUEST_LIFETIME_MS,
  type SecretRequests,
  type UseComputer,
  type UseReceipt,
} from "./requests";

/** What a use there reads of Secrets' protected owner (`SecretsSettings`' own). */
type Owner = { protected: ProtectedSecrets; requests: SecretRequests };

/** What `SecretsSettings` lends its uses on a computer that runs work. */
export type ElsewhereHost = {
  /** The protected owner, opened when it is not open yet. */
  ready: () => Promise<Owner | undefined>;
  now: () => number;
  /** The owner open now, without opening one. */
  owner: () => Owner | undefined;
  /** Names the asking task as a requester, so it hears how the use ends. */
  track: (owner: Owner, receipt: UseReceipt, task: string) => void;
  /**
   * Raises a waiting use's approval card, the same card as a use asked for
   * here; `revises` names an earlier ask whose card it replaces in place.
   */
  offerUse: (owner: Owner, request: string, notice?: string, revises?: string) => Promise<void>;
  /** The waiting use of this task whose card a new ask revises in place (`UseCards.revisable`). */
  revisable: (owner: Owner, request: string, task: string) => string | undefined;
  /** Which tasks asked for each use; a task that cancels leaves it. */
  requesters: UseRequesters;
};

/**
 * Uses a task on a computer that runs work asks the home for (docs/secrets.md,
 * "On a computer that runs work"), for Settings' controller (`SecretsSettings`),
 * which decides each on its own card: this keeps which computer and task own
 * each use, and hands its values there once.
 */
export class SecretUsesElsewhere {
  /** Values of approved uses whose programs run on a computer that runs work, each handed once. */
  readonly handoffs = new SecretHandoffs();
  /** The computer each such use runs on, by request: only that computer and task take or end it. */
  private readonly elsewhereOf = new Map<string, { computer: string; task: string }>();
  /**
   * Uses whose conversation there closed or restarted: only their receipt is
   * still read, by that computer and task, so a status asked there after a
   * restart answers the use's durable receipt. Process-local, as `elsewhereOf` is.
   */
  private readonly formerlyOf = new Map<string, { computer: string; task: string }>();

  constructor(private readonly host: ElsewhereHost) {}

  /**
   * A task's Secrets on a computer that runs work (docs/secrets.md, "On a
   * computer that runs work"): what that computer asks for its task, with
   * the facts its recipient bound there. The home decides each use with the
   * same card, saved decisions and history as one here; an approved use's
   * values go to that computer once, through `take`. The computer and task
   * are the work route's own, never the request's words.
   */
  async elsewhere(
    context: { task: string; computer: UseComputer },
    input: PlacedSecretUseInput,
  ): Promise<PlacedSecretUseAnswer> {
    const owner = await this.host.ready();
    const mine = (request: string) => {
      const placed = this.elsewhereOf.get(request);
      return placed?.computer === context.computer.id && placed.task === context.task;
    };
    const receipt = (found: UseReceipt | undefined) =>
      found
        ? {
            request: found.request,
            state: found.state,
            ...exitOf(found),
            ...(found.reason ? { reason: found.reason } : {}),
          }
        : null;
    switch (input.op) {
      case "check": {
        const check = owner
          ? await owner.requests.checkElsewhere(context.computer, input.facts as RecipientFacts, {
              task: context.task,
            })
          : ({ problem: "unavailable" } as const);
        // Where no allow can be carried out, a run only the captain's card could
        // allow is refused before any card (`forOlderComputer` keeps it
        // `unavailable` for a computer that reads no `confirmation`).
        return {
          check:
            owner &&
            "decision" in check &&
            check.decision === "ask" &&
            (await secretAllowsWhere(owner.protected)) === "nowhere"
              ? { problem: "confirmation" }
              : check,
        };
      }
      case "inject": {
        if (!owner) return { receipt: { request: input.id, state: "unavailable" } };
        // The computer names the intent too, so a run there never answers one asked here.
        const intent = taskIntent(context.task, `${context.computer.id}\u0000${input.id}`);
        const handed = await owner.requests.injectElsewhere(
          intent,
          {
            id: input.id,
            reason: input.reason,
            facts: input.facts as RecipientFacts,
            computer: { ...context.computer },
            hand: (request, values, authorized, launched) =>
              this.handoffs.hand(request, values, authorized, launched),
          },
          { task: context.task },
        );
        if (!this.elsewhereOf.has(handed.request))
          this.elsewhereOf.set(handed.request, {
            computer: context.computer.id,
            task: context.task,
          });
        oneOperation(mine(handed.request));
        this.host.track(owner, handed, context.task);
        if (handed.state === "waiting")
          await this.host.offerUse(
            owner,
            handed.request,
            undefined,
            this.host.revisable(owner, handed.request, context.task),
          );
        // A run the task's allowance covers runs in place there, so the files
        // beside its script load (docs/secrets.md, "Allow for this task").
        // Only a computer marked `inPlace` is covered by one, so an older
        // computer's strict schema never meets the field.
        const covered =
          context.computer.inPlace === true &&
          owner.protected.describe(handed.request)?.allowance !== undefined;
        return {
          receipt: receipt(owner.requests.status(handed.request) ?? handed),
          ...(covered ? { inPlace: true as const } : {}),
        };
      }
      case "status": {
        const before = this.formerlyOf.get(input.request);
        const was = before?.computer === context.computer.id && before.task === context.task;
        return {
          receipt:
            owner && (mine(input.request) || was)
              ? receipt(owner.requests.status(input.request))
              : null,
        };
      }
      case "cancel": {
        if (!owner || !mine(input.request)) return { receipt: null };
        this.host.requesters.left(input.request, context.task);
        return { receipt: receipt(await owner.requests.cancel(input.request)) };
      }
      case "ended":
        if (mine(input.request)) this.handoffs.ended(input.request, input.result);
        return { ok: true };
    }
  }

  /**
   * That computer's take of an approved use's values: once, after the home's
   * last authorization check and that use's start, or the state it reached
   * without them. It waits while the use waits for approval, at most until
   * the use's own lifetime ends.
   */
  async take(
    context: { task: string; computer: UseComputer },
    request: string,
    call: string,
  ): Promise<PlacedSecretTakeAnswer> {
    const owner = await this.host.ready();
    if (!owner) return { state: "unavailable" };
    for (;;) {
      // Checked at each wake: a take its computer forgot, gone with its conversation, takes nothing.
      const placed = this.elsewhereOf.get(request);
      if (placed?.computer !== context.computer.id || placed.task !== context.task)
        return { state: "unavailable" };
      // The work route asks a cut-off call again under its own id: that call receives the same values.
      const given = this.handoffs.take(request, call);
      if ("values" in given) return given;
      if (given.none === "taken") return { state: "taken" };
      if (given.none === "changed") return { state: "invalidated" };
      const status = owner.requests.status(request);
      if (!status) return { state: "unavailable" };
      if (status.state === "executing" && !this.handoffs.taken(request)) {
        // Started, its values not yet handed: they follow at once.
        await this.handoffs.wait(
          request,
          this.host.now() + SECRET_REQUEST_LIFETIME_MS,
          this.host.now(),
        );
        continue;
      }
      if (status.state !== "waiting") return { state: status.state };
      const expires = owner.requests.pending(request)?.expires ?? this.host.now();
      await this.handoffs.wait(request, expires, this.host.now());
    }
  }

  /**
   * The task's conversation on that computer closed for good or restarted
   * there, so nothing there follows its uses any more: a use whose values it
   * took ends unknown, one started but not taken ends unsent, one still
   * waiting is cancelled, and a take still waiting from before answers
   * unavailable instead of spending values later.
   */
  elsewhereGone(context: { task: string; computer: string }): void {
    for (const [request, placed] of [...this.elsewhereOf]) {
      if (placed.computer !== context.computer || placed.task !== context.task) continue;
      this.elsewhereOf.delete(request);
      this.formerlyOf.set(request, placed);
      this.handoffs.gone(request);
      if (this.host.owner()?.requests.status(request)?.state === "waiting")
        void this.host
          .owner()
          ?.requests.cancel(request)
          .catch(() => undefined);
      this.handoffs.wake(request);
    }
  }
}

function exitOf(receipt: UseReceipt): { exitCode?: number } {
  return receipt.exitCode === undefined ? {} : { exitCode: receipt.exitCode };
}

/**
 * The same answer for a computer whose build reads no typed confirmation
 * refusal (`secret-use-confirmation.md`): its strict schema takes only the
 * older problems and receipt fields, and both mean nothing was asked.
 */
export function forOlderComputer(answer: PlacedSecretUseAnswer): PlacedSecretUseAnswer {
  if ("check" in answer && "problem" in answer.check && answer.check.problem === "confirmation")
    return { check: { problem: "unavailable" } };
  if ("receipt" in answer && answer.receipt?.reason) {
    const { reason: _reason, ...receipt } = answer.receipt;
    return { receipt };
  }
  return answer;
}
