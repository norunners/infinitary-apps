import { servedTextBlocks } from "@shared/servedFrame";
import type { SessionImage } from "../session/session";
import { type ModelChoice, modelChoiceOf } from "./acpReading";

/** A prompt's blocks: its words, then its images. */
export function promptBlocks(text: string, images?: SessionImage[]): Record<string, unknown>[] {
  return [
    // A person's typed words go as a text block of their own (`servedTextBlocks`).
    ...servedTextBlocks(text).map((block) => ({ type: "text", text: block })),
    ...(images ?? []).map((image) => ({
      type: "image",
      data: image.data,
      mimeType: image.mimeType,
    })),
  ];
}

/** The model choice a session update carries, when it is a model update. */
export function updatedModelChoice(update: Record<string, unknown>): ModelChoice | undefined {
  if (update.sessionUpdate === "current_model_update") {
    return modelChoiceOf({
      models: { currentModelId: update.currentModelId, availableModels: [] },
    });
  }
  if (update.sessionUpdate === "config_option_update") {
    return modelChoiceOf({ configOptions: update.configOptions });
  }
  return undefined;
}

export function currentModelOf(update: Record<string, unknown>): string | undefined {
  return updatedModelChoice(update)?.current;
}
