# Grok pictures

The captain asked whether crewmates could make pictures with a Grok subscription the way they do with a Codex plan, and approved INF-12002's plan, whose one part this is, with the Grok row starting on, as INF-11689's `image_default` answer set for Codex.
A crewmate's `generate_image` now also makes a picture through the person's Grok subscription, with one request to xAI's images endpoint, after the crewmate's own sign-in and the Codex accounts (`docs/image-generation.md`).
It takes a `.jpg` path as well as a `.png` one and asks each service for that format; Grok makes only JPEG pictures with no transparent background, so a `.png` path or a transparent background goes to Codex alone.
The tool is served while the crewmate's computer has a Codex account or a Grok subscription that may make pictures; the Grok meter is read at each call, and no Grok picture is made without a reading that shows credits left.
The first mate's own tools and prompt are unchanged.

## Served sentence ledger

From `node scripts/served-sentences.ts`, crewmate side:

1. tool generate_image: "Make one picture with OpenAI's image model through the person's Codex plan and save it as a new PNG." Kept: it now names the Codex plan (OpenAI) or Grok subscription (xAI), a PNG or JPEG, and that Grok makes only opaque JPEGs.
2. tool generate_image: "Only the prompt and the references you name leave your conversation, to OpenAI." Kept: "to that service" names OpenAI or xAI, which the answer names.
3. tool generate_image · path: "A new .png path in your working copy or task folder; an existing file is never replaced." Kept: it adds `.jpg`.
4. crewmate instructions, crewmates served the tool: "You can make pictures with your `generate_image` tool, through the person's Codex plan and counted on its allowance: ..." Kept: it now reads "through the person's Codex plan or Grok subscription".

- Altered (tool answers): `generate_image made "<path>"` now continues `with Codex:` or `with Grok:` and names a JPEG's size; `generate_image made nothing: <reason>.` gains fixed reasons for each Grok switch, account, meter and xAI failure, and for a transparent background with a `.jpg` path, which carry the order and format rules the description leaves out.

This adds about 20 tokens to a served crewmate's tool list and about 3 to its instructions, and changes no first mate fixed context.
