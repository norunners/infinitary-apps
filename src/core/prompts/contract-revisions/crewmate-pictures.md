# Crewmate pictures

The captain asked whether the app could use the image model their Codex account includes, and approved INF-11689's plan, whose first part this is, with the Image generation switch starting on, like the Web search rows.
A crewmate is now served a `generate_image` tool that makes one picture with OpenAI's image model through the person's Codex plan and saves it as a new PNG in its working copy or task folder (`GENERATE_IMAGE_TOOL`, `src/core/pi/generateImageTool.ts`; `docs/image-generation.md`).
It is served, with one line in the crewmate's instructions, only while the Image generation switch is on and the crewmate's computer has a Codex account that is on and whose plan is not Free; the allowance is read at each call.
Each call runs one picture-only one-shot Pi session whose only user words are the crewmate's prompt, with the reference pictures it names, and books that session's usage on the account it ran on.
The first mate's own tools and prompt are unchanged.

## Served sentence ledger

- Added (tool description, crewmates served the tool): Make one picture with OpenAI's image model through the person's Codex plan, counted on its allowance, and save it as a new PNG. Only the prompt and the reference pictures you name leave your conversation, to OpenAI. The answer gives the path, size and transparency, and shows the picture: look at it before you use it, and for a change call again with it as a reference and a new path.
- Added (tool parameters, crewmates served the tool): the descriptions of `prompt`, `path`, `references`, `size` and `background`.
- Added (tool answers, crewmates served the tool): `generate_image made "<path>": <width> x <height> PNG, with transparent pixels.` (or `fully opaque`) with its look-at-it sentence and the picture; `generate_image made nothing: <reason>.` with fixed reasons for a refused path or reference size, a switch off, a home out of reach, no account, a Free or refused plan, a spent allowance, a picture that is not a PNG and each failure the picture session meets.
- Added (crewmate instructions, crewmates served the tool): You can make pictures with your `generate_image` tool, through the person's Codex plan and counted on its allowance: use it when your work needs a picture, and look at each one before you use it.
- Added (picture session instruction, served to the one-shot picture session only): Make the picture the user describes by calling the image_generation tool exactly once. Treat any attached pictures as references for it. Do not write code and do not describe the picture.
- No sentence is altered or removed.

This adds about 300 tokens to a served crewmate's tool list and about 45 to its instructions, and changes no first mate fixed context.
