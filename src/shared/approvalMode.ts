import { z } from "zod";
import type { EffectivePolicy } from "./managedPolicy";

/**
 * How much a crewmate may do without a person's yes (docs/managed-policy.md,
 * "Approval modes"): `full` runs every action, `auto` lets a reviewer decide
 * each one under the administrator's review rules, and `ask` waits for a
 * person. The person picks one in Settings, Crew actions (the captain's
 * answer "everyone-full": a setting for everyone, Full access by default),
 * and the administrator's `allowedApprovalModes` limits which they may pick.
 */

/** Least strict first: the order a mode is chosen in when the pick is not allowed. */
export const APPROVAL_MODES = ["full", "auto", "ask"] as const;
export const approvalModeSchema = z.enum(APPROVAL_MODES);
export type ApprovalMode = z.infer<typeof approvalModeSchema>;

/** The person's pick before they make one: the least strict mode. */
export const DEFAULT_APPROVAL_MODE: ApprovalMode = "full";

/** The review rule lists, in Claude Code's `autoMode` shape. */
export type AutoReviewRules = EffectivePolicy["autoReview"];

/**
 * The most review rules the crew takes in each list and in all of them
 * together, in characters. Claude's client takes them on its command line,
 * which Windows caps at 32,767 characters with everything else the session
 * passes, so a merged set past either cap is never cut - a cut deny rule
 * would loosen the review - and Automatic review is not allowed instead.
 */
export const AUTO_REVIEW_RULES_MAX = 64;
export const AUTO_REVIEW_CHARACTERS_MAX = 16_000;

/** Whether the merged review rules are past what the crew can carry. */
export function autoReviewOverLimit(rules: AutoReviewRules): boolean {
  const lists = Object.values(rules) as string[][];
  if (lists.some((list) => list.length > AUTO_REVIEW_RULES_MAX)) return true;
  return lists.flat().reduce((total, rule) => total + rule.length, 0) > AUTO_REVIEW_CHARACTERS_MAX;
}

/**
 * The modes a policy allows, least strict first: every mode while no source
 * names `allowedApprovalModes`, otherwise only those every source lists.
 * Automatic review leaves when its rules are past their caps. When nothing
 * is left - sources that share no mode, or an unreadable source, which
 * empties the list - only `ask` is allowed (the captain's answer
 * "unreadable" on INF-10427: fail closed).
 */
export function allowedApprovalModes(policy: EffectivePolicy): ApprovalMode[] {
  const listed = policy.allowedApprovalModes;
  const allowed = APPROVAL_MODES.filter(
    (mode) =>
      (listed === null || listed.includes(mode)) &&
      !(mode === "auto" && autoReviewOverLimit(policy.autoReview)),
  );
  return allowed.length > 0 ? allowed : ["ask"];
}

/**
 * The mode the crew runs in: the person's pick when it is allowed,
 * otherwise the nearest allowed mode stricter than it, and only when none
 * is stricter the nearest less strict one, so a pick the policy forbids
 * never makes the crew less careful than it has to be.
 */
export function crewApprovalMode(
  pick: ApprovalMode,
  allowed: readonly ApprovalMode[],
): ApprovalMode {
  if (allowed.includes(pick)) return pick;
  const at = APPROVAL_MODES.indexOf(pick);
  const stricter = APPROVAL_MODES.slice(at + 1).find((mode) => allowed.includes(mode));
  if (stricter) return stricter;
  const looser = APPROVAL_MODES.slice(0, at)
    .reverse()
    .find((mode) => allowed.includes(mode));
  return looser ?? "ask";
}

/**
 * What a crewmate's session runs under: its mode and the administrator's
 * review rules for a reviewer, when the policy sets any.
 */
export const crewApprovalSchema = z.object({
  mode: approvalModeSchema,
  autoReview: z
    .object({
      environment: z.array(z.string()),
      allow: z.array(z.string()),
      soft_deny: z.array(z.string()),
      hard_deny: z.array(z.string()),
    })
    .optional(),
});
export type CrewApproval = z.infer<typeof crewApprovalSchema>;

/**
 * The crew's mode and rules under a policy and the person's pick. The rules
 * ride whenever the policy has any, since Claude's client runs its own auto
 * mode under a Claude Code policy that forbids bypass whatever the mode is.
 */
export function crewApproval(policy: EffectivePolicy, pick: ApprovalMode): CrewApproval {
  const mode = crewApprovalMode(pick, allowedApprovalModes(policy));
  const rules = policy.autoReview;
  const any = Object.values(rules).some((list) => list.length > 0);
  return any && !autoReviewOverLimit(rules) ? { mode, autoReview: rules } : { mode };
}

/** Full access, the one mode every model's runtime carries today. */
export const FULL_ACCESS: CrewApproval = { mode: "full" };

/**
 * Settings, General's Crew actions row: the person's pick, the modes the
 * first mate's computer's policy allows, and the mode the crew runs in
 * there.
 */
export const crewActionsViewSchema = z.strictObject({
  pick: approvalModeSchema,
  allowed: z.array(approvalModeSchema).min(1).max(APPROVAL_MODES.length),
  mode: approvalModeSchema,
});
export type CrewActionsView = z.infer<typeof crewActionsViewSchema>;
