import { Type } from "typebox";
import { MAX_REFERENCES } from "../image/pictureFiles";
import { callWithSignal, crewmateTool, stringEnum } from "../session/tools";
import { IMAGE_BACKGROUNDS, IMAGE_SIZES } from "./codexImage";

/**
 * A crewmate's picture tool (INF-11689's and INF-12002's approved plans;
 * docs/image-generation.md): one picture through the person's Codex plan
 * or Grok subscription, written as a new PNG or JPEG in the working copy or
 * task folder. Served only while an account here may make pictures and its
 * switch is on when the session opens; each call reads the switches and
 * the allowance again.
 */
export const GENERATE_IMAGE_TOOL_NAME = "generate_image";

// i18n-exempt: a tool definition served to the crewmate's model
export const GENERATE_IMAGE_TOOL = crewmateTool({
  name: GENERATE_IMAGE_TOOL_NAME,
  label: "Make a picture",
  description: `Make one picture through the person's Codex plan (OpenAI) or Grok subscription (xAI) and save it as a new PNG or JPEG; Grok makes only opaque JPEGs. Only the prompt and the references you name leave your conversation, to that service. For a change, call again with the picture as a reference and a new path.`,
  parameters: Type.Object({
    prompt: Type.String({
      description: "What the picture shows: subject, style, colors, framing and any text.",
    }),
    path: Type.String({
      description:
        "A new .png or .jpg path in your working copy or task folder; an existing file is never replaced.",
    }),
    references: Type.Optional(
      Type.Array(Type.String(), {
        description: `Up to ${MAX_REFERENCES} PNG, JPEG or WebP pictures in your working copy or task folder for it to follow.`,
      }),
    ),
    size: Type.Optional(
      stringEnum(IMAGE_SIZES, {
        description: "Width x height in pixels; the model may make another.",
      }),
    ),
    background: Type.Optional(
      stringEnum(IMAGE_BACKGROUNDS, {
        description: "transparent for a sprite or icon.",
      }),
    ),
  }),
  bind: ({ onGenerateImage }) =>
    onGenerateImage &&
    (async (params, signal) => {
      const { isError: _error, ...output } = await callWithSignal(
        onGenerateImage,
        [params],
        signal,
      );
      return output;
    }),
});
