import { type ComputerSignIns, signInPlace } from "@shared/signIns";
import type { ClaudeComputers } from "../../src/core/accounts/claudeAccountCardsHost";
import {
  AccountSelectors,
  type AccountSelectorsOptions,
  choiceThere,
  SelectionMarks,
  selectorsAttachment,
} from "../../src/core/computers/accountChoice";
import type { AccountFacts } from "../../src/core/computers/accountFacts";
import { signInsNowOf } from "../../src/core/computers/deviceComputer";
import type { AccountAttachment } from "../../src/core/orchestrator/crewSupervisorOptions";
import type { AccountSelectorOptions } from "../../src/core/routing/accountRouter";
import type { PoolChoice } from "../../src/core/routing/computerPool";

/**
 * Every computer's account selector as the home composes it
 * (`HomeRouting.selectors`), for a harness with no home accounts of its
 * own: each computer that runs work chooses over what it last said
 * (`said`), by the one rule, and the home chooses over its own facts
 * (`home`, as `ownAccountFacts` builds them), or holds no account. A pick is recorded in `decisions` when one is given; a task's
 * project, which Use on reads, comes from `projectOf`.
 */
export function computerSelectors(
  said: (deviceId: string) => ComputerSignIns | null | undefined,
  options: {
    now?: () => number;
    decisions?: AccountSelectorOptions["decisions"];
    /** This Mac's own account facts (`ownAccountFacts`); absent, none. */
    home?: () => AccountFacts | null;
    projectOf?: (taskId: string) => string | null;
    /** The read projection each computer's selector runs its reads in (`AccountSelectorsOptions.readFacts`). */
    readFacts?: AccountSelectorsOptions["readFacts"];
  } = {},
): AccountSelectors {
  const now = options.now ?? Date.now;
  const decisions = options.decisions ?? {
    recordAccount: () => 0,
    latestRouting: () => undefined,
  };
  return new AccountSelectors({
    home: options.home ?? (() => null),
    said: (deviceId) => said(deviceId) ?? null,
    projectOf: options.projectOf ?? (() => null),
    decisions,
    marks: new SelectionMarks(now),
    now,
    ...(options.readFacts ? { readFacts: options.readFacts } : {}),
  });
}

/**
 * How a computer's routing pool binds its accounts over one report, as the
 * home binds it (`PlacedAccounts.served`): by that computer's selector.
 */
export function choiceOver(
  deviceId: string,
  signIns: ComputerSignIns | null | undefined,
  now: () => number = Date.now,
): PoolChoice {
  return choiceThere(
    computerSelectors(() => signIns, { now }).over(deviceId, () => signIns),
    signIns,
  );
}

/**
 * The account surface the crew consumes (`AccountAttachment`), as the home
 * wires it (`startHomeCrew`): a start or resume on a computer that runs work
 * asks that computer's selector, one here asks this Mac's.
 */
export function homeAttachment(selectors: AccountSelectors): AccountAttachment {
  return selectorsAttachment(selectors);
}

/**
 * The computer port as the Claude account rules read it, for a harness
 * with no home accounts of its own: each computer that runs work stands as
 * it last said (`said`), read by the port's own adapter (`signInsNowOf`),
 * and is named by `names` (its id when absent).
 */
export function computersSaying(
  said: (deviceId: string) => ComputerSignIns | null | undefined,
  options: { now: () => number; names?: Record<string, string> },
): ClaudeComputers {
  return {
    at: (deviceId) =>
      deviceId === null
        ? { id: null, place: null, signIns: { now: () => ({ accounts: [], allowance: null }) } }
        : {
            id: deviceId,
            place: signInPlace({ name: options.names?.[deviceId] ?? deviceId, onThisMac: false }),
            signIns: {
              now: () => {
                const last = said(deviceId);
                return last ? signInsNowOf(last, options.now()) : null;
              },
            },
          },
  };
}
