import { randomUUID } from "node:crypto";
import {
  SECRET_APPROVAL_CARD_WORDS,
  SECRET_ROWS_WORDS,
  SECRETS_WORDS,
  type SecretUseAnswer,
  secretRowReading,
} from "@shared/secrets";
import { withoutKept } from "./answersForUse";
import { runWords, type SecretAllowsWhere, type SecretAsk, secretApprovers } from "./approvalCard";
import type { Rule } from "./authority";
import type { ProtectedSecrets } from "./protected";
import { SECRET_REQUEST_LIFETIME_MS, type SecretRequests } from "./requests";

type RowAnswers = readonly { name: string; values: readonly string[] }[] | undefined;

/**
 * The answers of a Secrets card listing several uses (docs/secrets.md, "Uses
 * that wait together"; INF-10968's plan, part 1). A click answers exactly the
 * rows this offer listed (`rows`), read off the click's boxes: Only this time,
 * Allow for each task and Always allow ask the system once for every ticked
 * row still waiting, each row getting its own proof bound to its own digest,
 * and refuse every row read unticked; Not now refuses every listed row. A
 * click whose reading of a row is no answer the box offers runs nothing.
 * `settle` draws the card again with the rows still waiting, or takes it
 * down, once the click is done.
 */
export function answersForRows(context: {
  owner: { protected: ProtectedSecrets; requests: SecretRequests };
  rows: readonly string[];
  ask: (request: string) => SecretAsk & { operation: string; operations?: readonly string[] };
  now: () => number;
  say: (message: string) => void;
  settle: (message?: string) => Promise<void>;
  offers: { where: SecretAllowsWhere; forTask: boolean; always: boolean };
}): {
  label: string;
  run: (proof?: unknown, answers?: RowAnswers) => Promise<void>;
  kind: SecretUseAnswer;
}[] {
  const { owner, rows } = context;
  const words = SECRET_APPROVAL_CARD_WORDS;
  const say = async (message: string) => {
    context.say(message);
    await context.settle(message);
  };
  /**
   * The listed rows a click allows and refuses, or undefined when it reads a
   * box as no answer it offers. A row the click carries no reading of, as
   * from a window that draws no field, stays allowed, as on an integration
   * card (docs/integrations.md).
   */
  const read = (answers: RowAnswers) => {
    const readings = rows.map((request) => ({
      request,
      reading: secretRowReading(answers, request),
    }));
    if (readings.some(({ reading }) => reading === "unreadable")) return undefined;
    return {
      ticked: readings.filter(({ reading }) => reading !== "unticked").map((one) => one.request),
      unticked: readings.filter(({ reading }) => reading === "unticked").map((one) => one.request),
    };
  };
  const stillWaiting = async () => {
    if (rows.some((request) => owner.requests.status(request)?.state === "waiting")) {
      await say(
        (await owner.protected.canConfirm())
          ? words.unconfirmed
          : words.confirmElsewhere(secretApprovers(owner.protected)),
      );
    } else await context.settle();
  };
  const allow =
    (kind: "once" | "task" | "always") => async (_proof?: unknown, answers?: RowAnswers) => {
      // `CardActions` refuses such a click before it reaches here; this keeps
      // any other caller from reading an unknown answer as a tick.
      const picked = read(answers);
      if (!picked) {
        await context.settle();
        return;
      }
      if ((await owner.protected.status()) !== "available") {
        await say(words.locked);
        return;
      }
      // Each ticked row still waits and binds what its row showed; one that
      // changed ends `invalidated` here, before anything is asked.
      const ticked: { request: string; digest: string; expires: number }[] = [];
      for (const request of picked.ticked) {
        if (!owner.requests.pending(request) || !(await owner.requests.recheck(request))) continue;
        const pending = owner.requests.pending(request);
        if (pending) ticked.push({ request, ...pending });
      }
      if (ticked.length === 0) {
        await say(picked.ticked.length === 0 ? SECRET_ROWS_WORDS.noneTicked : words.gone);
        return;
      }
      let proposal: ReturnType<ProtectedSecrets["proposeAuthority"]>;
      if (kind === "always") {
        const authority = owner.protected.authority();
        if (!authority) return;
        const asks = ticked.map(({ request }) => {
          const ask = context.ask(request);
          const refs = (owner.protected.describe(request)?.secrets ?? []).map((one) => one.ref);
          return { ask, refs, keys: ask.operations ?? [ask.operation] };
        });
        if (asks.some(({ ask }) => !ask.operation)) return;
        // An Ask that covers one of these runs would outrank its new Allow; the person just answered it.
        const covered = (rule: Rule) =>
          rule.effect === "ask" &&
          asks.some(
            ({ refs, keys }) =>
              refs.includes(rule.secret) &&
              (rule.operation === undefined || keys.includes(rule.operation)),
          );
        // Two rows of the same run on the same secret save one Allow, not two.
        const allows = new Map<string, Rule>();
        for (const { ask, refs } of asks)
          for (const secret of refs)
            if (!allows.has(JSON.stringify([secret, ask.operation])))
              allows.set(JSON.stringify([secret, ask.operation]), {
                id: randomUUID(),
                effect: "allow",
                secret,
                operation: ask.operation,
                note: runWords(ask.run),
              });
        const rules: Rule[] = [
          ...authority.rules.filter((rule) => !covered(rule)),
          ...allows.values(),
        ];
        proposal = owner.protected.proposeAuthority({
          rules: withoutKept(rules, await owner.protected.metadata()),
          devices: authority.devices,
        });
        if (!proposal) return;
      }
      const count = ticked.length;
      const proofs = await owner.protected.confirmUses(
        ticked,
        kind === "task" ? "task" : "once",
        kind === "always"
          ? SECRET_ROWS_WORDS.confirmAlways(count)
          : kind === "task"
            ? SECRET_ROWS_WORDS.confirmTask(count)
            : SECRET_ROWS_WORDS.confirmOnce(count),
        proposal
          ? { digest: proposal.digest, expires: context.now() + SECRET_REQUEST_LIFETIME_MS }
          : undefined,
      );
      if (!proofs) {
        await stillWaiting();
        return;
      }
      // Oldest row first, each with its own proof. Each run is awaited only
      // until it starts: a later row's proof must not wait out an earlier
      // run past its window, and Always allow's decision, saved below, ends
      // any use still waiting when it meets it.
      for (const [i, { request }] of ticked.entries())
        await owner.requests.approve(request, proofs.uses[i], "launched");
      for (const request of picked.unticked)
        if (owner.requests.status(request)?.state === "waiting") await owner.requests.deny(request);
      if (proposal && proofs.authority) {
        const started = ticked.every(
          ({ request }) => owner.requests.status(request)?.state !== "waiting",
        );
        const saved = started
          ? await owner.protected.saveAuthority(proposal.authority, proofs.authority)
          : undefined;
        context.say(saved === "stored" ? words.allowed : words.notKept);
      }
      await stillWaiting();
    };
  const deny = async () => {
    for (const request of rows)
      if (owner.requests.status(request)?.state === "waiting") await owner.requests.deny(request);
    await context.settle();
  };
  const { where, forTask, always } = context.offers;
  const lasting = where === "here";
  // The footer draws the default last, so this reads Not now, Always allow,
  // Allow for each task, then Only this time, as a one-use card does.
  return [
    ...(where === "nowhere"
      ? []
      : [{ label: SECRETS_WORDS.once, run: allow("once"), kind: "allow-once" as const }]),
    { label: SECRETS_WORDS.deny, run: deny, kind: "deny" },
    ...(lasting && always
      ? [{ label: SECRETS_WORDS.always, run: allow("always"), kind: "allow-always" as const }]
      : []),
    ...(where !== "nowhere" && forTask
      ? [{ label: SECRETS_WORDS.eachTask, run: allow("task"), kind: "allow-task" as const }]
      : []),
  ];
}
