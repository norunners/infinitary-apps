import { AsyncLocalStorage } from "node:async_hooks";
import { type FoldedInto16, hasSince16 } from "@shared/contractFeatures";
import type { ContractChangeName } from "./connection/contractChanges";

/**
 * The paired view asking: the paired device it is, when known, and the
 * contract version and changes its hello said.
 */
type Asking = {
  view: string | undefined;
  version: string | undefined;
  changes: readonly string[] | undefined;
};

const asking = new AsyncLocalStorage<Asking>();

/**
 * Runs a paired view's request, so that whatever it opens later on the way,
 * such as a sign-in's page, opens where the person is (docs/view.md, "Pages
 * it would open"), and so that what it changes can name the paired device
 * that asked (docs/secrets.md, "Remote decisions"). `version` and
 * `changes` are the contract and the changes that view's hello said.
 */
export function asAView<T>(
  work: () => T,
  from: { view?: string; version?: string; changes?: readonly string[] } = {},
): T {
  return asking.run(
    { view: from.view || undefined, version: from.version, changes: from.changes },
    work,
  );
}

export function askedFromAView(): boolean {
  return asking.getStore() !== undefined;
}

/**
 * Whether the paired view whose request this work began with has an addition
 * major 16 folded in: it speaks that major, or lists the addition's name.
 */
export function askingViewHas(name: FoldedInto16): boolean {
  const from = asking.getStore();
  return hasSince16(from?.version, from?.changes, name);
}

/**
 * Whether the paired view whose request this work began with listed a named
 * contract change, as `listsChange` reads it. It imports only the name's type:
 * the command processes that load this module have no changes folder to read.
 */
export function askingViewLists(change: ContractChangeName): boolean {
  return asking.getStore()?.changes?.includes(change) ?? false;
}

export function askingView(): string | undefined {
  return asking.getStore()?.view;
}

/**
 * The paired view whose request this work began with, in a captain actor's
 * fields (`ActionActor`), or undefined for this computer's own window. A
 * view whose device went unnamed still answers, with no `view`.
 */
export function askingViewActor():
  | { view?: string; viewVersion?: string; viewChanges?: readonly string[] }
  | undefined {
  const from = asking.getStore();
  if (!from) return undefined;
  return {
    ...(from.view ? { view: from.view } : {}),
    ...(from.version !== undefined ? { viewVersion: from.version } : {}),
    ...(from.changes !== undefined ? { viewChanges: from.changes } : {}),
  };
}
