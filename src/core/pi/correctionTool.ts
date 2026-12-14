import { Type } from "typebox";
import {
  type CorrectionCaseRequest,
  correctionCaseRequestSchema,
} from "../decisions/correctionCases";
import { boundTool, stringEnum } from "../session/tools";

/** Reach for an already flagged case, not a duty to inspect other replies. */
export function createCorrectionTool(handle: (request: CorrectionCaseRequest) => Promise<unknown>) {
  return boundTool({
    name: "correction_case",
    label: "Handle a flagged correction",
    // i18n-exempt: served to the first mate, stays English
    description:
      "Only for the correction-review wake's case, whose words say which op comes when. recover confirms only a matching saved revision; guide with no task ids finishes without interrupting anyone. Never writes directions or authorizes work.",
    parameters: Type.Object({
      op: stringEnum(["inspect", "offer", "ignore", "recover", "guide"]),
      inputId: Type.Integer(),
      reach: Type.Optional(
        // i18n-exempt: a parameter description served only to the first mate's model
        Type.String({
          description:
            'On offer, where the instruction applies, named on the card\'s question and its default Keep: a project\'s id, "everywhere" or "captain" (First mate only). A replacement keeps its kept direction\'s reach unless this names another.',
        }),
      ),
      secondReach: Type.Optional(
        // i18n-exempt: a parameter description served only to the first mate's model
        Type.String({
          description:
            "On offer, another reach for a second Keep button, which saves the same wording there.",
        }),
      ),
      projectId: Type.Optional(
        // i18n-exempt: a parameter description served only to the first mate's model
        Type.String({ description: "The older name of reach." }),
      ),
      text: Type.Optional(Type.String()),
      directionId: Type.Optional(
        // i18n-exempt: a parameter description served only to the first mate's model
        Type.String({
          description:
            "On offer, the kept direction from inspect's keptDirections whose wording this replaces, instead of adding a second rule beside it.",
        }),
      ),
      untilTask: Type.Optional(
        Type.String({
          description:
            // i18n-exempt: served to the first mate, stays English
            "On offer, the key of the open task whose finish retires the rule: the build, or a waiting task assigned to you that waits for its release or another event.",
        }),
      ),
      expectedRevision: Type.Optional(
        // i18n-exempt: a parameter description served only to the first mate's model
        Type.Integer({ description: "On offer, that kept direction's current revision." }),
      ),
      affectedTaskIds: Type.Optional(Type.Array(Type.String())),
      reply: Type.Optional(
        Type.String({
          description: "On offer, answer a wording reply on the same ordinary card.",
        }),
      ),
      answersMessage: Type.Optional(
        Type.Integer({
          description:
            "The actual latestWrittenSource.messageId from inspect that your reply answers.",
        }),
      ),
      explicitSourceId: Type.Optional(
        Type.String({
          description:
            "On recover, latestWrittenSource.sourceId from inspect, when the captain's words explicitly keep the offered instruction.",
        }),
      ),
    }),
    run: async (value) => ({
      text: JSON.stringify(await handle(correctionCaseRequestSchema.parse(value))),
    }),
  });
}
