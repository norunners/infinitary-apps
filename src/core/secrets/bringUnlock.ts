import { randomUUID } from "node:crypto";
import type { SourceOutput } from "./bringOutput";
import type { BoundSource } from "./bringSource";
import { canonical } from "./custody";
import type { ProtectedSecrets, UseDescription } from "./protected";
import type { RecipientFacts } from "./recipient";
import { type ElsewhereUse, type PreparedUse, validInjection } from "./requests";

export type PreparedBringUnlock = {
  request: string;
  use: PreparedUse;
  described: UseDescription;
  takeOutput(): SourceOutput | undefined;
};

/** Check the mapping by the same credential-variable rules as inject. */
export function validBringUses(uses: Record<string, string>): boolean {
  return validInjection({ id: "bring", reason: "bring", argv: ["bring"], env: uses });
}

/**
 * A bring whose program runs on a computer that runs work: the recipient that
 * computer bound, and how the keys reach it once (`ElsewhereUse`).
 */
export type BringUnlockThere = Pick<ElsewhereUse, "computer" | "hand"> & { facts: RecipientFacts };

/**
 * The checked recipient is bound before showing the card, here or on the
 * computer that runs work the source is on (`there`); no key is opened here.
 */
export async function prepareBringUnlock(
  owner: ProtectedSecrets,
  source: Extract<BoundSource, { kind: "run" }>,
  uses: Record<string, string>,
  reason: string,
  key: string,
  limitMs: number,
  authorized: () => boolean,
  there?: BringUnlockThere,
): Promise<PreparedBringUnlock | undefined> {
  const request = randomUUID();
  let output: SourceOutput | undefined;
  const id = `bring:${key}`;
  const use = there
    ? await owner.prepareBringElsewhere(
        {
          id,
          reason,
          facts: there.facts,
          computer: there.computer,
          hand: (one, values, allowed, launched) =>
            authorized() ? there.hand(one, values, allowed, launched) : Promise.resolve("changed"),
        },
        request,
      )
    : await owner.prepareBringProgram(
        { id, reason, argv: source.argv, cwd: source.folder, env: uses },
        request,
        {
          limitMs,
          authorized,
          receive: (one) => {
            output = one;
          },
        },
      );
  if (!use || "refused" in use) return undefined;
  const described = owner.describe(request);
  if (
    use.rule === "never" ||
    !described ||
    canonical(described.facts.env) !== canonical(uses) ||
    canonical(described.facts.argv) !== canonical(source.argv) ||
    described.facts.executable.path !== source.program.path ||
    described.facts.executable.sha256 !== source.program.sha256 ||
    described.facts.interpreter?.path !== source.interpreter?.path ||
    described.facts.interpreter?.sha256 !== source.interpreter?.sha256 ||
    described.facts.interpreter?.arg !== source.interpreter?.arg ||
    described.facts.cwd !== source.folder
  ) {
    await use.dispose(use.rule === "never" ? "denied" : "invalidated");
    return undefined;
  }
  return {
    request,
    use,
    described,
    takeOutput() {
      const result = output;
      output = undefined;
      return result;
    },
  };
}
