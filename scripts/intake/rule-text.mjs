/**
 * The Outside intake rule's prompt, as Settings, Automation keeps it (docs/outside-intake.md,
 * "The rule"). The page quotes the prompt once, and its last line, `Rule text <hash>`, names a
 * hash of every line above it, so the list step can tell from the hash the first mate copies into
 * its brief whether the saved prompt is the one `main` holds.
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const PAGE = new URL("../../docs/outside-intake.md", import.meta.url);
const FIRST_LINE = "Outside intake round.";
const HASH_LINE = /^Rule text ([0-9a-f]{12})$/;

/** The quoted prompt as its lines, the hash line included. */
export function quotedPrompt(page) {
  const lines = page.split("\n");
  const start = lines.indexOf(`> ${FIRST_LINE}`);
  if (start < 0) throw new Error(`docs/outside-intake.md quotes no prompt starting "${FIRST_LINE}"`);
  const end = lines.findIndex((line, i) => i > start && !line.startsWith(">"));
  return lines.slice(start, end < 0 ? undefined : end).map((line) => line.replace(/^> ?/, ""));
}

/** The hash of the prompt's lines above its hash line. */
export function ruleHash(lines) {
  return createHash("sha256").update(lines.join("\n")).digest("hex").slice(0, 12);
}

/** What the page quotes, the hash it names and the hash its words have. */
export function ruleText(page) {
  const lines = quotedPrompt(page);
  const named = lines.at(-1)?.match(HASH_LINE)?.[1] ?? null;
  const words = named ? lines.slice(0, -1) : lines;
  return { text: lines.join("\n"), named, hash: ruleHash(words) };
}

function main() {
  const { values } = parseArgs({
    options: {
      check: { type: "boolean", default: false },
      saved: { type: "string" },
      page: { type: "string" },
    },
  });
  const { text, named, hash } = ruleText(readFileSync(values.page ?? PAGE, "utf8"));
  if (!values.check) {
    if (named !== hash) {
      console.error(`The page's prompt ends with Rule text ${named ?? "(none)"}, but its words hash to ${hash}: fix the page first.`);
      process.exit(1);
    }
    console.log(text);
    return;
  }
  if (named !== hash) {
    console.log(`Page mismatch: the quoted prompt ends with Rule text ${named ?? "(none)"}, but its words hash to ${hash}.`);
    process.exit(1);
  }
  if (values.saved !== undefined) {
    const saved = values.saved.trim().replace(/^Rule text /, "");
    if (saved !== hash) {
      console.log(
        `Saved rule mismatch: the saved prompt names Rule text ${saved || "(none)"}, and main's is ${hash}. Save the text node scripts/intake/rule-text.mjs prints as the Outside intake rule's prompt.`,
      );
      process.exit(1);
    }
  }
  console.log(`Rule text ${hash} matches${values.saved !== undefined ? " the saved prompt" : " the page"}.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
