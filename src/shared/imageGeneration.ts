import { z } from "zod";

/**
 * The Image generation list in Settings → Intelligence (INF-11689's approved
 * plan; docs/image-generation.md): the places a crewmate's `generate_image`
 * may make a picture. Codex is the person's own Codex plan, Grok their own
 * Grok subscription (INF-12002's approved plan), each shown while an
 * account of it that can make pictures is connected here or on a computer
 * that runs work.
 */
export const IMAGE_GENERATION_ROWS = ["codex", "grok"] as const;
export type ImageGenerationRow = (typeof IMAGE_GENERATION_ROWS)[number];
export const imageGenerationRowSchema = z.enum(IMAGE_GENERATION_ROWS);

/**
 * The choice: each row's switch, a row never switched absent. An absent
 * switch is on: the captain's `image_default` answer on the plan, "On, like
 * the Web search rows", which the Grok row keeps.
 */
export const imageGenerationChoiceSchema = z
  .object({ codex: z.boolean(), grok: z.boolean() })
  .partial();
export type ImageGenerationChoice = z.infer<typeof imageGenerationChoiceSchema>;

/** Whether a row's switch is on under a choice. */
export function imageRowAllowed(choice: ImageGenerationChoice, row: ImageGenerationRow): boolean {
  return choice[row] !== false;
}

/** The list as Settings draws it: the rows shown, in order, each with its switch. */
export const imageGenerationViewSchema = z.object({
  rows: z.array(z.object({ id: imageGenerationRowSchema, allowed: z.boolean() })),
});
export type ImageGenerationView = z.infer<typeof imageGenerationViewSchema>;

/** The list shown: each row only while an account of it that can make pictures is connected. */
export function imageGenerationView(
  choice: ImageGenerationChoice,
  connected: (row: ImageGenerationRow) => boolean,
): ImageGenerationView {
  return {
    rows: IMAGE_GENERATION_ROWS.filter(connected).map((id) => ({
      id,
      allowed: imageRowAllowed(choice, id),
    })),
  };
}

/**
 * What the app knows of one account for pictures, read from the account
 * and its allowance reading: the row it makes pictures for, whether it is
 * on, its plan as the reading names it (absent before a reading), whether
 * its allowance is spent, and whether it keeps going on credits
 * (`answersOnCredits`). Only a Grok subscription sign-in is ever a Grok
 * account here: an API-key sign-in bills each picture in dollars.
 */
export type ImageAccount = {
  id: string;
  row: ImageGenerationRow;
  enabled: boolean;
  plan?: string;
  spent: boolean;
  onCredits: boolean;
  /**
   * A Grok account's meter: its shared credits window was read. Past that
   * pool xAI draws the account's prepaid credit, so a Grok account with no
   * reading never draws.
   */
  metered?: boolean;
  /** A picture request on it met the provider's refusal for its plan, and its plan reading has not changed since. */
  planRefused?: boolean;
};

/**
 * What one call's picture needs from the service: a PNG, which only Codex
 * makes (xAI answered JPEG at both its low and medium quality), and
 * a transparent background, which xAI has no setting for.
 */
export type ImageNeeds = { png: boolean; transparent: boolean };

/** Whether a row's service can make a picture with these needs. */
export function imageRowMakes(row: ImageGenerationRow, needs: ImageNeeds): boolean {
  return row === "codex" || (!needs.png && !needs.transparent);
}

/**
 * OpenAI's Free plans make no pictures ("Image generation isn't available on
 * the Free plan", OpenAI's Codex pricing page). The Codex usage reading names
 * them `free`, and a free workspace seat `free_workspace`.
 */
export function isFreePlan(plan: string | undefined): boolean {
  return plan !== undefined && /^free(\b|_)/i.test(plan.trim());
}

/**
 * Whether an account is served the tool as a session opens: its row's
 * switch is on, it is on, no request on it met a refusal for its plan since
 * its plan was last read, and a Codex account's plan is not a Free plan. A
 * plan not yet read is not called Free; the provider's refusal is what
 * stops it then, and marks it.
 */
export function imageAccountServes(choice: ImageGenerationChoice, account: ImageAccount): boolean {
  return (
    imageRowAllowed(choice, account.row) &&
    account.enabled &&
    account.planRefused !== true &&
    (account.row !== "codex" || !isFreePlan(account.plan))
  );
}

/**
 * Whether one call may send a picture request to an account, read at the
 * call: it is served, its service can make the picture asked, and its
 * allowance allows it. A Codex account draws while its allowance is left or
 * it keeps going on credits; a Grok account only while its meter was read
 * with shared credits left. This is the rule that no picture request
 * reaches an account whose switch is off, that is off, whose plan is Free
 * or was refused, or whose allowance rules it out
 * (`src/core/image/imageService.test.ts` checks it in every case up to its
 * bound).
 */
export function imageAccountDraws(
  choice: ImageGenerationChoice,
  account: ImageAccount,
  needs: ImageNeeds,
): boolean {
  if (!imageAccountServes(choice, account) || !imageRowMakes(account.row, needs)) return false;
  if (account.row === "grok") return account.metered === true && !account.spent;
  return !account.spent || account.onCredits;
}

/**
 * The accounts one call may try, in order: only those that may draw, the
 * crewmate's own account first, then Codex accounts with allowance left,
 * then Codex accounts on credits, then Grok accounts, each group in the
 * order given.
 */
export function imageAccountsToTry(
  choice: ImageGenerationChoice,
  accounts: readonly ImageAccount[],
  needs: ImageNeeds,
  own?: string,
): ImageAccount[] {
  const drawing = accounts.filter((account) => imageAccountDraws(choice, account, needs));
  const rank = (account: ImageAccount) =>
    account.id === own ? 0 : account.row === "grok" ? 3 : account.spent ? 2 : 1;
  return drawing
    .map((account, index) => ({ account, index }))
    .sort((a, b) => rank(a.account) - rank(b.account) || a.index - b.index)
    .map(({ account }) => account);
}

/** Why a row found no account to draw on, in the order a person would fix it. */
export type ImageRefusal = "off" | "none" | "format" | "free" | "plan" | "unread" | "spent";

/** Why each row found no account to draw on, read off the accounts as they stand, in the rows' order. */
export function imageRefusals(
  choice: ImageGenerationChoice,
  accounts: readonly ImageAccount[],
  needs: ImageNeeds,
): { row: ImageGenerationRow; reason: ImageRefusal }[] {
  return IMAGE_GENERATION_ROWS.map((row) => ({
    row,
    reason: rowRefusal(
      row,
      choice,
      accounts.filter((account) => account.row === row),
      needs,
    ),
  }));
}

function rowRefusal(
  row: ImageGenerationRow,
  choice: ImageGenerationChoice,
  accounts: readonly ImageAccount[],
  needs: ImageNeeds,
): ImageRefusal {
  if (!imageRowAllowed(choice, row)) return "off";
  const on = accounts.filter((account) => account.enabled);
  if (on.length === 0) return "none";
  if (!imageRowMakes(row, needs)) return "format";
  const unplanned = (account: ImageAccount) =>
    account.planRefused === true || (row === "codex" && isFreePlan(account.plan));
  if (on.every(unplanned)) return on.some((account) => account.planRefused) ? "plan" : "free";
  if (row === "grok" && on.every((account) => unplanned(account) || account.metered !== true))
    return "unread";
  return "spent";
}
