import { z } from "zod";
import { cardFileSchema } from "./cardFiles";
import { cardReadsSchema, cardViewsSchema } from "./cardReads";
import {
  cardEffectSchema,
  cardMutationSchema,
  cardPictureSchema,
  riskDeclarationSchema,
} from "./cards";
import { planPartsSchema } from "./planParts";
import { putOffUntilSchema } from "./putOff";
import { requiredActionsSchema } from "./requiredActions";

/**
 * The card shapes a computer that runs work hands its home for a crewmate
 * there (`inf:work:card`), beside the work requests that carry them (`work.ts`).
 */

/**
 * A card a crewmate on that computer emitted, as declared: an action may come
 * without a label, which the home's host words or refuses (FI3-249).
 */
export const placedCardSchema = z.object({
  title: z.string(),
  body: z.string(),
  actions: z.array(
    z.object({
      id: z.string(),
      label: z.string().optional(),
      default: z.boolean().optional(),
      effect: cardEffectSchema.optional(),
      danger: z.boolean().optional(),
      /** Its author's own way to say no, so the home adds no Decline beside it (`card-action-declines.md`); an older home drops it. */
      declines: z.literal(true).optional(),
      until: putOffUntilSchema.optional(), // a put-off choice the home keeps and raises again
    }),
  ),
  id: z.string().optional(),
  pictures: z.array(cardPictureSchema).optional(),
  /** Files for the captain kept there, by reference; the home names this computer. */
  files: z.array(cardFileSchema.omit({ computer: true })).optional(),
  presentationRevision: z.number().int().positive().optional(),
  sinceSeen: z.string().optional(), // what changed since the captain last saw a merge card for it
  width: z.enum(["wide", "full"]).optional(),
  holdsPlace: z.boolean().optional(),
  reply: z.string().optional(),
  /** Its reply is a progress note (major 15); an older home drops it. */
  interim: z.boolean().optional(),
  riskDeclaration: riskDeclarationSchema.optional(),
  requiredActions: requiredActionsSchema.optional(),
  /** A plan card's parts (`plan-parts.md`); an older home drops them. */
  planParts: planPartsSchema.optional(),
  asking: z.boolean().optional(),
  designOnly: z.boolean().optional(),
  /** The choice on it is not its task's answer (INF-1226, `Card.continues`). */
  continues: z.boolean().optional(),
  /** It answers the captain's message it is about (INF-1610, `Card.answering`). */
  answering: z.boolean().optional(),
  /** It re-asks a question answered on this card, on purpose (`card-asks-again.md`); an older home drops it. */
  asksAgain: z.object({ card: z.string(), why: z.string() }).optional(),
  /** A write on someone else's card (major 15); an older home drops them. */
  expectedRevision: z.string().optional(),
  contributionReason: z.string().optional(),
  operationId: z.string().optional(),
  answersMessage: z.number().int().optional(),
  /** The label of the card's door to its task's browser, from a crewmate whose task has one there. */
  browserButton: z.string().optional(),
  /** Its request that the captain take its browser over (docs/task-browser.md, "Asking for help"). */
  browserHandoff: z
    .object({
      site: z.string(),
      reason: z.string(),
      after: z.string(),
      /** The saved sign-in its browser was given did not sign the page in (docs/task-browser.md, "Signed-in sites"). */
      savedFailed: z.literal(true).optional(),
      /** The captain signs in there, so the take opens the kept profile (`browser-sign-in-mark.md`); an older home drops it. */
      signIn: z.literal(true).optional(),
    })
    .optional(),
  /** Bind the shown ordinary action to a recorded validation request; INF-1824: `gaps` names further gaps of the same version, drawn as one checklist. */
  validationDecision: z
    .object({ request: z.string(), action: z.string(), gaps: z.array(z.string()).optional() })
    .optional(),
  /** The page from its task's project that its browser button opens (docs/task-browser.md, "A page from the project"). */
  browserPage: z.string().optional(),
  /** The live reads and views its body may use while open (`card-live-reads.md`); an older home drops them. */
  reads: cardReadsSchema.optional(),
  sql: cardViewsSchema.optional(),
  /** The ordinary action whose click the home keeps as the captain's yes, and what it covers (docs/delivery-rigor.md, "What the captain already allowed"). */
  allows: z
    .object({ action: z.string(), covers: z.string(), gate: z.string().optional() })
    .optional(),
  /** The standing yes beside a kept write's send, and its direction's words (docs/forge.md, "A yes that still stands"). */
  standing: z.object({ covers: z.string() }).optional(),
});

export const cardRefusalReasonSchema = z.enum(["checks", "ci-cap", "review", "shape", "other"]);

/** A card answer: shown, or refused with the typed reason a completion card's refusal keeps. */
export const placedCardAnswerSchema = z.union([
  z.object({
    shown: z.literal(true),
    cardId: z.string().optional(),
    /** What a write on someone else's card did (major 15). */
    mutation: cardMutationSchema.optional(),
  }),
  z.object({
    refused: z.object({ message: z.string(), reason: cardRefusalReasonSchema, why: z.string() }),
  }),
]);
export type PlacedCardAnswer = z.infer<typeof placedCardAnswerSchema>;
