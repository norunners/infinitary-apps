import { decisionStateSchema } from "@shared/decisions";
import { z } from "zod";

export const correctionSourceSchema = z.object({
  key: z.string().min(1),
  kind: z.enum(["composer", "card", "crewmate-tab"]),
  at: z.number(),
  taskId: z.string().optional(),
  cardId: z.string().optional(),
  observationId: z.string().optional(),
  askId: z.string().optional(),
  inboxId: z.number().int().optional(),
});
export type CorrectionSource = z.infer<typeof correctionSourceSchema>;
export const correctionOfferSchema = z.object({
  cardId: z.string(),
  cardOfferId: z.string().optional(),
  directionId: z.string(),
  /**
   * The reach Keep saves at: a project's id, `everywhere` or `captain` (First
   * mate only). Once the captain presses the second Keep, it is that reach.
   */
  projectId: z.string(),
  text: z.string(),
  keepActionId: z.string(),
  declineActionId: z.string(),
  /** The second Keep, which saves the same wording at another reach. */
  second: z.object({ projectId: z.string(), keepActionId: z.string() }).optional(),
  expectedRevision: z.number().int().optional(),
  savedRevision: z.number().int().optional(),
  /** The open task whose finish retires the direction, when the offer keeps it only until then. */
  until: z.object({ taskId: z.string(), key: z.string() }).optional(),
});
export type CorrectionOffer = z.infer<typeof correctionOfferSchema>;
export const correctionInputSchema = z.object({
  kind: z.literal("correction-input"),
  source: correctionSourceSchema,
  state: decisionStateSchema,
  offer: correctionOfferSchema.optional(),
  previousOffers: z.array(correctionOfferSchema).optional(),
  choiceOfferId: z.string().optional(),
  explicitSourceId: z.string().optional(),
});
export type CorrectionInput = z.infer<typeof correctionInputSchema>;
export type CorrectionReview = {
  kind: "correction-review";
  inputId: number;
  source: CorrectionSource;
  saved?: true;
  selected?: true;
  /** The one more ask after a turn on the first ended without the save landing. */
  retry?: true;
};
