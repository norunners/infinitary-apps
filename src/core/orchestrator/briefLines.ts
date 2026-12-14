import type { RepoDelivery } from "@shared/repos";
import { appTool } from "../axi/appToolWords";

// The lines both intentBrief.ts and reviewBrief.ts write: intentBrief.ts
// re-exports reviewBrief.ts, so these live apart from both and no module
// imports a value back from the one re-exporting it.

/**
 * INF-2796: work that needs the change merged first is an after-merge step
 * on its story, which the merge card draws and the merge files.
 */
export const AFTER_MERGE_DELIVERY_RULE =
  "Work needing this merged first goes in the story's afterMerge";

/**
 * What each delivery asks of finished work. In a project with batched pull
 * requests (docs/forge.md, "Batches of your own") the pushed branch is the
 * change, with no pull request of its own.
 */
export function deliveryText(delivery: RepoDelivery): string {
  switch (delivery) {
    case "direct-pr":
      return `direct-pr - finished work is pushed and opened as a pull request where the project lives (git push, then ${appTool("show_merge_card")}, or ${appTool("open_change")} where ${appTool("show_merge_card")} is not served). ${AFTER_MERGE_DELIVERY_RULE}`;
    case "queue-pr":
      return `queue-pr - finished work is pushed to its branch where the project lives and its story confirmed (git push, then ${appTool("open_change")}), with no pull request of its own. The captain's merge click puts the approved version in line: the app combines the captain's approved changes into one batch pull request, one commit for each change, and merges it once its checks pass. ${AFTER_MERGE_DELIVERY_RULE}`;
    case "local-only":
      return "local-only - work merges on a local branch and never leaves the machine";
  }
}

export const USER_WORDS_PRECEDENCE =
  "The user's words, verbatim - these outrank every elaboration below, including your own:";
