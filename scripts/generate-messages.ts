/**
 * The message compiler (docs/i18n.md, "The catalog"): reads every language's
 * catalog under src/shared/i18n/messages/, one folder per language of area
 * files (`messages/<tag>/<area>.json`), checks each against the English
 * source, and writes src/shared/i18n/messages.generated.ts, one typed
 * function per message that answers in the process's current language, and
 * one module per other language under src/shared/i18n/translations/, which a
 * process loads only once it speaks that language (docs/i18n.md, "One
 * language loaded at a time"). The compiled files import only their
 * siblings, so they run in every process with no package at run time. They
 * are built, never committed: install, the typecheck, the tests and the
 * build each write them first (`writeCompiledMessages`).
 *
 * Each area file keeps its messages in name order, and each glossary its
 * terms, so two changes that add different messages write different lines
 * and merge without a clash; the compiler lays the catalogs and glossaries
 * out that way when it writes, and `--check` refuses any other layout.
 *
 * An app panel's own messages, named with its prefix (`APP_PANEL_PREFIXES`),
 * compile instead into `messages.generated.ts` in the panel's folder: a panel
 * reaches only React, the design library and its own files (docs/i18n.md,
 * "The app's own panels"), so that module imports nothing and reads the
 * language its frame's document speaks.
 *
 * It also writes the phone's side (docs/i18n.md, "On the phone"): Apple's
 * string files for each language the phone ships, typed Swift functions that
 * word them, and the parity fixture the phone's tests replay against the
 * desktop's own wording of saved facts. The Android app gets the same: a
 * `strings.xml` for each language, typed Kotlin functions that word them,
 * and the same fixture (docs/android-build.md, "Words").
 *
 *   node scripts/generate-messages.ts             lays out the catalogs and glossaries, writes the compiled files
 *   node scripts/generate-messages.ts --check     exits 1 naming each catalog problem, or a phone file out of step
 *   node scripts/generate-messages.ts --compiled  writes only the desktop's compiled modules
 *   node scripts/generate-messages.ts --phone     writes the compiled files as the bare run does, laying out no catalog or glossary
 *
 * A merge batch runs `--phone` on its combined changes (scripts/batch-regenerate.ts):
 * its own commit may hold only files the project marks generated, and the
 * catalogs and glossaries are each change's own. It writes the phone's files
 * the bare run would write, and leaves them as they are when a catalog has a
 * problem, which `--check` names next.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  isPseudoLanguage,
  languageFormatTag,
  PSEUDO_LANGUAGES,
  SOURCE_LANGUAGE,
} from "../src/shared/i18n/languages.ts";
import { printErrors } from "./github-errors.ts";
import { ANDROID_APP_FIXTURES, ANDROID_KIT, ANDROID_KIT_RESOURCES, ANDROID_RES, ktName } from "./phone-android.ts";

export const CATALOG_DIR = "src/shared/i18n/messages";
export const COMPILED_PATH = "src/shared/i18n/messages.generated.ts";
/** The folder of each translation's own compiled module, beside the shared one; built, never committed. */
export const TRANSLATIONS_DIR = "src/shared/i18n/translations";
/** A translation's module, by its path from the shared module's folder. */
export const translationFile = (tag: string): string => `translations/${tag}.generated.ts`;
/** The design skill's glossaries, one per translation (docs/i18n.md, "Translating"). */
export const GLOSSARY_DIR = ".claude/skills/infinitary-design/copy/glossary";

/** Names in order: by UTF-16 code unit, the same on every computer. */
export const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * A message's area: its name's first word, `file` for `fileCancel`. Each
 * language keeps one file per area, `messages/<tag>/<area>.json`, with its
 * messages in name order (docs/i18n.md, "The catalog").
 */
export function areaOf(id: string): string {
  return /^[a-z0-9]+/.exec(id)?.[0] ?? id;
}

export const catalogFile = (tag: string, id: string): string =>
  `${CATALOG_DIR}/${tag}/${areaOf(id)}.json`;

const PHONE_KIT = "ios/Infinitary/InfinitaryKit";
/** The typed Swift functions that word the phone's Apple string files. */
export const PHONE_MESSAGES_PATH = `${PHONE_KIT}/Sources/InfinitaryKit/PhoneMessages.generated.swift`;
/** The fixture the phone's tests replay: saved facts and the desktop's English for each. */
export const PHONE_WORDS_FIXTURE = `${PHONE_KIT}/Tests/InfinitaryKitTests/Fixtures/PhoneWords.generated.json`;
const phoneStringsDir = (tag: string) => `${PHONE_KIT}/Sources/InfinitaryKit/Resources/${tag}.lproj`;

/**
 * A message named with this prefix is the phone's own: it compiles into the
 * phone's Apple string files alone, never the desktop's compiled file, and no
 * saved fact names it (docs/i18n.md, "On the phone").
 */
export const PHONE_PREFIX = "phone";
const isPhoneOwn = (id: string) => new RegExp(`^${PHONE_PREFIX}[A-Z0-9]`).test(id);

/** The phone app's Info.plist, whose English permission prompts the catalog words in every language. */
export const PHONE_INFO_PLIST = "ios/Infinitary/Info.plist";
export const PHONE_INFO_PLIST_MESSAGES: Readonly<Record<string, string>> = {
  NSCameraUsageDescription: "phonePromptCamera",
  NSFaceIDUsageDescription: "phonePromptFaceId",
  NSLocalNetworkUsageDescription: "phonePromptLocalNetwork",
  // INF-7850 part 2: Share on an opened card file can save a picture or video to Photos, which asks with these words.
  NSPhotoLibraryAddUsageDescription: "phonePromptPhotosAdd",
};
const phoneInfoPlistStrings = (tag: string) => `ios/Infinitary/InfinitaryApp/${tag}.lproj/InfoPlist.strings`;

/**
 * The Shortcuts actions' fixed words (INF-7418, docs/ios.md "Shortcuts"): iOS reads an action's title, description,
 * parameter titles, its card type and its returned facts' names from the app's own `Localizable.strings` at the key the Swift names, which is
 * the message's name, so the compiler writes these into `InfinitaryApp/<tag>.lproj/Localizable.strings`.
 */
export const PHONE_APP_INTENT_MESSAGES: readonly string[] = [
  "phoneShortcutCardType",
  "phoneShortcutCheckDescription",
  "phoneShortcutCheckTitle",
  "phoneShortcutGlanceCards",
  "phoneShortcutGlanceType",
  "phoneShortcutGlanceWaiting",
  "phoneShortcutGlanceWorking",
  "phoneShortcutMessageAsk",
  "phoneShortcutMessageDescription",
  "phoneShortcutMessageTitle",
  "phoneShortcutMessageWords",
  "phoneShortcutOpenCard",
  "phoneShortcutOpenDescription",
  "phoneShortcutOpenTitle",
];
/**
 * The phrases Siri and Spotlight offer for the Shortcuts actions, each with one `{app}` blank for the app's name. iOS
 * finds a phrase's translation in `AppShortcuts.strings` at the English phrase the Swift types, with
 * `${applicationName}` for the name, so `--check` refuses a Swift file whose phrases differ from the catalog's English.
 */
export const PHONE_SHORTCUT_PHRASES: readonly string[] = [
  "phoneShortcutPhraseCheck",
  "phoneShortcutPhraseMessage",
  "phoneShortcutPhraseMyCard",
  "phoneShortcutPhraseOpen",
  "phoneShortcutPhraseWaiting",
];
export const PHONE_SHORTCUTS_SWIFT = "ios/Infinitary/InfinitaryApp/PhoneShortcuts.swift";
const phoneAppStrings = (tag: string, table: string) => `ios/Infinitary/InfinitaryApp/${tag}.lproj/${table}.strings`;

/**
 * Each app panel folder's message prefix: a message named with it belongs to
 * that panel alone and compiles into the panel's own module, never the
 * shared one (docs/i18n.md, "The app's own panels").
 */
export const APP_PANEL_PREFIXES: Readonly<Record<string, string>> = {
  activity: "activityPanel",
  automation: "automationPanel",
  knowledge: "knowledgePanel",
  now: "nowPanel",
  "batches-panel": "batchesPanel",
};

/**
 * The app panels a built-in runbook shows, by the folder they are in
 * (`builtinPanelSource` in src/shared/plugins/frameLib.ts, which
 * `appPanels.test.ts` holds this to); every other is `src/panels/<id>/`.
 */
export const RUNBOOK_PANEL_DIRS: Readonly<Record<string, string>> = {
  "batches-panel": "resources/runbooks/batches/panel",
};

/** Where an app panel's messages compile to: beside its panel, in its folder. */
export function panelMessagesPath(panel: string): string {
  return `${RUNBOOK_PANEL_DIRS[panel] ?? `src/panels/${panel}`}/messages.generated.ts`;
}

function panelOf(id: string): string | undefined {
  return Object.entries(APP_PANEL_PREFIXES).find(([, prefix]) =>
    new RegExp(`^${prefix}[A-Z0-9]`).test(id),
  )?.[0];
}

type Part = { text: string } | { placeholder: string };

/** A message: one form, or one form per plural category of its selector. */
type Message = { kind: "text"; parts: Part[] } | { kind: "plural"; selector: string; forms: Map<string, Part[]> };

const IDENTIFIER = /^[a-z][A-Za-z0-9]*$/;
const PLURAL_CATEGORIES = new Set(["zero", "one", "two", "few", "many", "other"]);

/** A message's words split into runs; `{{` and `}}` write a brace. */
export function parseParts(source: string, where: string, problems: string[]): Part[] {
  const parts: Part[] = [];
  let text = "";
  for (let at = 0; at < source.length; at++) {
    const char = source[at];
    const next = source[at + 1];
    if ((char === "{" && next === "{") || (char === "}" && next === "}")) {
      text += char;
      at++;
      continue;
    }
    if (char === "}") {
      problems.push(`${where}: a lone } must be written }}`);
      continue;
    }
    if (char !== "{") {
      text += char;
      continue;
    }
    const end = source.indexOf("}", at);
    const name = end === -1 ? "" : source.slice(at + 1, end);
    if (!IDENTIFIER.test(name) || name === "input") {
      problems.push(`${where}: {${name}} is not a placeholder; name it in camelCase, or write a brace as {{`);
      at = end === -1 ? source.length : end;
      continue;
    }
    if (text) parts.push({ text });
    text = "";
    parts.push({ placeholder: name });
    at = end;
  }
  if (text) parts.push({ text });
  return parts;
}

function parseMessage(value: unknown, where: string, problems: string[]): Message | undefined {
  if (typeof value === "string") return { kind: "text", parts: parseParts(value, where, problems) };
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    problems.push(`${where}: a message is a string, or an object with "plural" and one string per plural form`);
    return undefined;
  }
  const { plural: selector, ...rest } = value as Record<string, unknown>;
  if (typeof selector !== "string" || !IDENTIFIER.test(selector)) {
    problems.push(`${where}: "plural" names the count that picks the form, in camelCase`);
    return undefined;
  }
  const forms = new Map<string, Part[]>();
  for (const [category, form] of Object.entries(rest)) {
    if (!PLURAL_CATEGORIES.has(category) || typeof form !== "string") {
      problems.push(`${where}: "${category}" is not a plural form; use zero, one, two, few, many or other, each a string`);
      continue;
    }
    forms.set(category, parseParts(form, `${where}.${category}`, problems));
  }
  return { kind: "plural", selector, forms };
}

function placeholdersOf(message: Message): string[] {
  const parts = message.kind === "text" ? message.parts : [...message.forms.values()].flat();
  const names = new Set(parts.flatMap((part) => ("placeholder" in part ? [part.placeholder] : [])));
  if (message.kind === "plural") names.add(message.selector);
  return [...names].sort();
}

/** The plural forms a language's messages must each give, from the runtime's own plural rules. */
function categoriesOf(tag: string): string[] {
  return [...new Intl.PluralRules(tag).resolvedOptions().pluralCategories].sort();
}

function checkPluralForms(message: Message, tag: string, where: string, problems: string[]): void {
  if (message.kind !== "plural") return;
  const wanted = categoriesOf(tag);
  const given = [...message.forms.keys()].sort();
  const missing = wanted.filter((category) => !given.includes(category));
  const unused = given.filter((category) => !wanted.includes(category));
  if (missing.length) problems.push(`${where}: ${tag} needs the plural forms ${missing.join(", ")}`);
  if (unused.length) problems.push(`${where}: ${tag} never uses the plural forms ${unused.join(", ")}; remove them`);
}

type Catalog = Map<string, Message>;

function parseCatalog(tag: string, source: string, problems: string[]): Catalog {
  const catalog: Catalog = new Map();
  let entries: unknown;
  try {
    entries = JSON.parse(source);
  } catch (error) {
    problems.push(`${CATALOG_DIR}/${tag}: not JSON (${(error as Error).message})`);
    return catalog;
  }
  if (!entries || typeof entries !== "object" || Array.isArray(entries)) {
    problems.push(`${CATALOG_DIR}/${tag}: a catalog is one object of messages by name`);
    return catalog;
  }
  for (const [id, value] of Object.entries(entries)) {
    const where = `${catalogFile(tag, id)}: ${id}`;
    if (!IDENTIFIER.test(id)) {
      problems.push(`${where}: a message's name is camelCase, starting with a lowercase letter`);
      continue;
    }
    const message = parseMessage(value, where, problems);
    if (message) catalog.set(id, message);
  }
  return catalog;
}

function checkTranslation(tag: string, catalog: Catalog, source: Catalog, problems: string[]): void {
  for (const id of source.keys()) {
    if (!catalog.has(id))
      problems.push(`${catalogFile(tag, id)}: ${id} is missing; translate it in the change that wrote the English`);
  }
  for (const [id, message] of catalog) {
    const english = source.get(id);
    const where = `${catalogFile(tag, id)}: ${id}`;
    if (!english) {
      problems.push(`${where} is not in the English catalog; remove it`);
      continue;
    }
    const want = placeholdersOf(english).join(", ");
    const have = placeholdersOf(message).join(", ");
    if (want !== have) problems.push(`${where}: fills {${have}} where English fills {${want}}`);
    if (message.kind === "plural" && english.kind === "plural" && message.selector !== english.selector) {
      problems.push(`${where}: counts "${message.selector}" where English counts "${english.selector}"`);
    }
    checkPluralForms(message, tag, where, problems);
  }
}

const ACCENTED: Record<string, string> = Object.fromEntries(
  [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((letter, index) => [
    letter,
    [..."áƀçðéƒĝĥîĵķļɱñöþǫŕšţûṽŵẋýžÅƁÇÐÉƑĜĤÎĴĶĻṀÑÖÞǪŔŠŢÛṼŴẊÝŽ"][index] as string,
  ]),
);

/**
 * The pseudo-languages' forms of an English message (docs/i18n.md, "The
 * pseudo-languages"): `en-XA` accents every letter, lengthens the words by
 * about a third and brackets the whole, so text that skipped the catalog
 * and text that would be cut off both show; `ar-XB` writes each run of
 * words right to left. Placeholders stay as the caller fills them.
 */
export function pseudoParts(tag: (typeof PSEUDO_LANGUAGES)[number], parts: Part[]): Part[] {
  if (tag === "ar-XB") return parts.map((part) => ("text" in part ? { text: `‮${part.text}‬` } : part));
  const letters = parts.reduce((sum, part) => sum + ("text" in part ? part.text.length : 0), 0);
  const accented = parts.map((part) =>
    "text" in part ? { text: [...part.text].map((char) => ACCENTED[char] ?? char).join("") } : part,
  );
  return [{ text: "[" }, ...accented, { text: ` ${"~".repeat(Math.ceil(letters / 3))}]` }];
}

function pseudoMessage(tag: (typeof PSEUDO_LANGUAGES)[number], message: Message): Message {
  if (message.kind === "text") return { kind: "text", parts: pseudoParts(tag, message.parts) };
  return {
    kind: "plural",
    selector: message.selector,
    forms: new Map([...message.forms].map(([category, parts]) => [category, pseudoParts(tag, parts)])),
  };
}

function templateOf(parts: Part[]): string {
  const body = parts
    .map((part) =>
      "text" in part
        ? part.text
            .replace(/[\\`]/g, (char) => `\\${char}`)
            .replace(/\$\{/g, "\\${")
            // Direction marks stay readable in the compiled file.
            .replace(/[‎‏‪-‮⁦-⁩]/g, (char) => `\\u${char.charCodeAt(0).toString(16)}`)
        : `\${${part.placeholder}}`,
    )
    .join("");
  return `\`${body}\``;
}

/** The return statement of one language's form of a message. */
function answerOf(message: Message, pluralLocale: string | undefined, count = "number"): string {
  if (message.kind === "text") return `return ${templateOf(message.parts)};`;
  const locale = pluralLocale ? `, ${JSON.stringify(pluralLocale)}` : "";
  const cases = [...message.forms]
    .filter(([category]) => category !== "other")
    .map(([category, parts]) => `case ${JSON.stringify(category)}: return ${templateOf(parts)};`);
  const other = message.forms.get("other") ?? [];
  return [
    `switch (pluralCategory(input.${message.selector}${count === "number" ? "" : ` as number`}${locale})) {`,
    ...cases.map((line) => `      ${line}`),
    `      default: return ${templateOf(other)};`,
    "    }",
  ].join("\n");
}

/** A translation's fills, read from its untyped input: the count, formatted, and each other blank as given. */
function fillsOf(english: Message): { names: string[]; fills: string[] } {
  const names = placeholdersOf(english);
  const selector = english.kind === "plural" ? english.selector : undefined;
  const fills = names.map((name) =>
    name === selector ? `  const ${name} = formatNumber(input.${name} as number);` : `  const ${name} = input.${name};`,
  );
  return { names, fills };
}

function compiledFunction(id: string, english: Message, languages: [string, Catalog][]): string {
  const names = placeholdersOf(english);
  const selector = english.kind === "plural" ? english.selector : undefined;
  const params = names.map((name) => `${name}: ${name === selector ? "number" : "string"}`).join("; ");
  const signature = names.length ? `input: { ${params} }` : "";
  const fills = names.map((name) =>
    name === selector ? `  const ${name} = formatNumber(input.${name});` : `  const ${name} = input.${name};`,
  );
  const branches = languages.flatMap(([tag, catalog]) => {
    const message = catalog.get(id);
    if (!message) return [];
    const pluralLocale = isPseudoLanguage(tag) ? SOURCE_LANGUAGE : undefined;
    return [`    case ${JSON.stringify(tag)}:`, `      ${answerOf(message, pluralLocale).replace(/\n/g, "\n  ")}`];
  });
  return [
    `export function ${id}(${signature}): string {`,
    ...fills,
    ...(branches.length ? ["  switch (currentLanguage()) {", ...branches, "  }"] : []),
    `  ${answerOf(english, undefined)}`,
    "}",
  ].join("\n");
}

/**
 * One message of the shared module: the loaded translation of the language
 * the process speaks when it has the message, and English otherwise.
 */
function sharedFunction(id: string, english: Message): string {
  const names = placeholdersOf(english);
  const selector = english.kind === "plural" ? english.selector : undefined;
  const params = names.map((name) => `${name}: ${name === selector ? "number" : "string"}`).join("; ");
  const signature = names.length ? `input: { ${params} }` : "";
  const fills = names.map((name) =>
    name === selector ? `  const ${name} = formatNumber(input.${name});` : `  const ${name} = input.${name};`,
  );
  return [
    `export function ${id}(${signature}): string {`,
    `  const translation = translated(currentLanguage())?.${id};`,
    `  if (translation) return translation(${names.length ? "input" : "NO_FILLS"});`,
    ...fills,
    `  ${answerOf(english, undefined)}`,
    "}",
  ].join("\n");
}

/** One message of a translation's module, as an entry of its table. */
function translatedEntry(id: string, english: Message, message: Message, pluralLocale: string | undefined): string {
  const { names, fills } = fillsOf(english);
  return [
    `  ${id}(${names.length ? "input" : "_input"}: Fills): string {`,
    ...fills.map((line) => `  ${line}`),
    `    ${answerOf(message, pluralLocale, "fill").replace(/\n/g, "\n  ")}`,
    "  },",
  ].join("\n");
}

/**
 * One translation's module (docs/i18n.md, "The catalog"): every message the
 * language has, as one table a process loads only once it speaks the
 * language (`src/shared/i18n/load.ts`).
 */
function translationModule(tag: string, catalog: Catalog, shared: [string, Message][]): string {
  const pluralLocale = isPseudoLanguage(tag) ? SOURCE_LANGUAGE : undefined;
  const entries = shared.flatMap(([id, english]) => {
    const message = catalog.get(id);
    return message ? [translatedEntry(id, english, message, pluralLocale)] : [];
  });
  const body = entries.join("\n");
  const uses = (helper: string) => body.includes(`${helper}(`);
  const helpers = ["formatNumber", "pluralCategory"].filter(uses);
  return [
    "// Generated by scripts/generate-messages.ts from src/shared/i18n/messages/; never edit by hand.",
    `// The ${tag} words of every shared message, loaded once a process speaks ${tag} (docs/i18n.md, "The catalog").`,
    ...(helpers.length ? [`import { ${helpers.join(", ")} } from "../format.ts";`] : []),
    'import type { Fills, Translation } from "../translations.ts";',
    "",
    "const translation: Translation = {",
    body,
    "};",
    "",
    "export default translation;",
    "",
  ].join("\n");
}

/** A run of words as Apple's format strings write it: `%` doubled, each placeholder by its place among English's blanks. */
function appleFormatOf(parts: Part[], blanks: string[], selector: string | undefined): string {
  return parts
    .map((part) => {
      if ("text" in part) return part.text.replace(/%/g, "%%");
      const place = blanks.indexOf(part.placeholder) + 1;
      return part.placeholder === selector ? `%${place}$ld` : `%${place}$@`;
    })
    .join("");
}

const stringsQuoted = (text: string) =>
  `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\t/g, "\\t")}"`;
const xmlEscaped = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * One language's Apple string files: each plain message in
 * `Localizable.strings`, each plural one in `Localizable.stringsdict`, its
 * count picking the form by the language's own plural rules. Blanks are
 * numbered by their place in English's sorted list, as `MESSAGE_FILLS` lists
 * them, so a translation that reorders its words keeps its fills.
 */
function appleStringFiles(catalog: Catalog, english: Catalog): { strings: string; stringsdict: string } {
  const strings: string[] = [];
  const plurals: string[] = [];
  for (const [id, source] of english) {
    const message = catalog.get(id) ?? source;
    const blanks = placeholdersOf(source);
    if (message.kind === "text") {
      strings.push(`${stringsQuoted(id)} = ${stringsQuoted(appleFormatOf(message.parts, blanks, undefined))};`);
      continue;
    }
    const place = blanks.indexOf(message.selector) + 1;
    const forms = [...message.forms].map(
      ([category, parts]) =>
        `      <key>${category}</key>\n      <string>${xmlEscaped(appleFormatOf(parts, blanks, message.selector))}</string>`,
    );
    plurals.push(
      [
        `  <key>${id}</key>`,
        "  <dict>",
        "    <key>NSStringLocalizedFormatKey</key>",
        `    <string>%${place}$#@${message.selector}@</string>`,
        `    <key>${message.selector}</key>`,
        "    <dict>",
        "      <key>NSStringFormatSpecTypeKey</key>",
        "      <string>NSStringPluralRuleType</string>",
        "      <key>NSStringFormatValueTypeKey</key>",
        "      <string>ld</string>",
        ...forms,
        "    </dict>",
        "  </dict>",
      ].join("\n"),
    );
  }
  const header = "Generated by scripts/generate-messages.ts from src/shared/i18n/messages/; never edit by hand.";
  return {
    strings: [`/* ${header} */`, ...strings, ""].join("\n"),
    stringsdict: [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      `<!-- ${header} -->`,
      '<plist version="1.0">',
      "<dict>",
      ...plurals,
      "</dict>",
      "</plist>",
      "",
    ].join("\n"),
  };
}

const swiftName = (name: string) => `\`${name}\``;

/**
 * The phone's typed messages: one Swift function per message, as the
 * desktop's compiled file has, worded from the Apple string files; and the
 * table `PhoneWords.word` fills a saved fact from.
 */
function phoneMessagesSwift(english: Catalog): string {
  const functions = [...english].map(([id, message]) => {
    const blanks = placeholdersOf(message);
    const selector = message.kind === "plural" ? message.selector : undefined;
    const params = blanks.map((name) => `${swiftName(name)}: ${name === selector ? "Int" : "String"}`).join(", ");
    return `    public static func ${swiftName(id)}(${params}) -> String { PhoneWords.format(${JSON.stringify(id)}, [${blanks.map(swiftName).join(", ")}]) }`;
  });
  const fills = [...english].map(([id, message]) => `        ${JSON.stringify(id)}: [${placeholdersOf(message).map((name) => JSON.stringify(name)).join(", ")}],`);
  const counts = [...english].flatMap(([id, message]) =>
    message.kind === "plural" ? [`        ${JSON.stringify(id)}: ${JSON.stringify(message.selector)},`] : [],
  );
  return [
    "// Generated by scripts/generate-messages.ts from src/shared/i18n/messages/; never edit by hand.",
    "// Run `node scripts/generate-messages.ts` after changing a catalog (docs/i18n.md, \"On the phone\").",
    "import Foundation",
    "",
    "/// The catalog's messages on the phone: one function per message, in the phone's language.",
    "public enum PhoneMessages {",
    ...functions,
    "}",
    "",
    "extension PhoneWords {",
    "    /// What each message fills, its count included, in the order its Apple format numbers them: the Mac's `MESSAGE_FILLS`.",
    "    static let fills: [String: [String]] = [",
    ...fills,
    "    ]",
    "",
    "    /// The fill whose count picks each plural message's form.",
    "    static let counts: [String: String] = [",
    ...counts,
    "    ]",
    "}",
    "",
  ].join("\n");
}

/** The resource folder Android reads a language from: `values` for English, which every other language falls back to. */
export function androidValuesDir(tag: string): string {
  if (tag === SOURCE_LANGUAGE) return `${ANDROID_RES}/values`;
  // A bare language keeps Android's short qualifier; one with a script or region takes the BCP 47 form.
  return tag.includes("-") ? `${ANDROID_RES}/values-b+${tag.replaceAll("-", "+")}` : `${ANDROID_RES}/values-${tag}`;
}

/**
 * Plain words as Android's resource compiler keeps them. It collapses a run of spaces and trims both ends, reads a
 * backslash, a quote or an apostrophe as an escape, and a leading `@` or `?` as a reference, so each of those is
 * escaped; and every string is formatted when read, so `%` is doubled.
 */
function androidText(text: string, first: boolean, last: boolean): string {
  let out = "";
  const chars = [...text];
  chars.forEach((char, at) => {
    const edge = (first && at === 0) || (last && at === chars.length - 1) || chars[at - 1] === " " || chars[at + 1] === " ";
    if (char === " ") out += edge ? "\\u0020" : " ";
    else if (char === "\\" || char === "'" || char === '"') out += `\\${char}`;
    else if (char === "\n") out += "\\n";
    else if (char === "\t") out += "\\t";
    else if (char === "%") out += "%%";
    else if (char === "&") out += "&amp;";
    else if (char === "<") out += "&lt;";
    else if (char === ">") out += "&gt;";
    else if ((char === "@" || char === "?") && first && at === 0) out += `\\${char}`;
    else if (char.charCodeAt(0) < 0x20) out += `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`;
    else out += char;
  });
  return out;
}

/**
 * A run of words as an Android format string, each blank `%N$s`, `N` its place among English's sorted blanks, so a
 * translation that reorders its words keeps its fills. The count is a blank too: the app writes its digits with ICU,
 * as the desktop's `Intl` does, where `%d` would write Arabic in Arabic-Indic digits the desktop never shows.
 */
function androidFormatOf(parts: Part[], blanks: string[]): string {
  return parts
    .map((part, at) => {
      if ("text" in part) return androidText(part.text, at === 0, at === parts.length - 1);
      return `%${blanks.indexOf(part.placeholder) + 1}$s`;
    })
    .join("");
}

/**
 * The string each language's `strings.xml` names its own catalog language in, so the app reads which catalog language
 * Android picked its words from, as the iPhone reads its string files' language. An underscore keeps it apart from
 * every catalog message's name, and it stays out of translation, so the pseudo-locales never rewrite the tag.
 */
const ANDROID_CATALOG_LANGUAGE = "catalog_language";

/**
 * One language's `strings.xml`: each message English words plainly a `<string>`, each it words by count a `<plurals>`
 * with a form per category. A resource keeps English's kind in every language, since the app looks a message up by
 * kind: a language that words a plural English message one way, as Korean does, gives it one `other` form.
 */
function androidStrings(tag: string, catalog: Catalog, english: Catalog): string {
  const lines = [`    <string name="${ANDROID_CATALOG_LANGUAGE}" translatable="false">${tag}</string>`];
  for (const [id, source] of english) {
    const message = catalog.get(id) ?? source;
    const blanks = placeholdersOf(source);
    if (source.kind === "text") {
      const parts = message.kind === "text" ? message.parts : (message.forms.get("other") ?? []);
      lines.push(`    <string name="${id}">${androidFormatOf(parts, blanks)}</string>`);
      continue;
    }
    const forms = message.kind === "text" ? new Map([["other", message.parts]]) : message.forms;
    lines.push(`    <plurals name="${id}">`);
    for (const [category, parts] of forms)
      lines.push(`        <item quantity="${category}">${androidFormatOf(parts, blanks)}</item>`);
    lines.push("    </plurals>");
  }
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    "<!-- Generated by scripts/generate-messages.ts from src/shared/i18n/messages/; never edit by hand. -->",
    '<resources xmlns:tools="http://schemas.android.com/tools" tools:ignore="MissingTranslation,ExtraTranslation,Untranslatable,PluralsCandidate,StringFormatCount">',
    ...lines,
    "</resources>",
    "",
  ].join("\n");
}

/**
 * The Android app's words: `strings.xml` for each language the phone ships, the languages Android offers in the app's
 * own language setting, one Kotlin function per message, and each message's fills and count in the order the format
 * strings number them, which a saved fact is worded by.
 */
function androidMessageFiles(english: Catalog, catalogs: Map<string, Catalog>): Record<string, string> {
  const files: Record<string, string> = {};
  for (const [tag, catalog] of catalogs) files[`${androidValuesDir(tag)}/strings.xml`] = androidStrings(tag, catalog, english);
  files[`${ANDROID_RES}/xml/locales_config.xml`] = [
    '<?xml version="1.0" encoding="utf-8"?>',
    "<!-- Generated by scripts/generate-messages.ts from the catalog's languages; never edit by hand. -->",
    '<locale-config xmlns:android="http://schemas.android.com/apk/res/android">',
    ...[...catalogs.keys()].map((tag) => `    <locale android:name="${tag}" />`),
    "</locale-config>",
    "",
  ].join("\n");
  const functions = [...english].map(([id, message]) => {
    const blanks = placeholdersOf(message);
    const selector = message.kind === "plural" ? message.selector : undefined;
    const params = blanks.map((name) => `${ktName(name)}: ${name === selector ? "Int" : "String"}`).join(", ");
    const count = selector ? `, count = ${ktName(selector)}` : "";
    return `    fun ${ktName(id)}(${params}): String = PhoneWords.format("${id}", listOf(${blanks.map(ktName).join(", ")})${count})`;
  });
  files[`${ANDROID_KIT}/PhoneMessages.generated.kt`] = [
    "// Generated by scripts/generate-messages.ts from src/shared/i18n/messages/; never edit by hand.",
    "// Run `node scripts/generate-messages.ts` after changing a catalog (docs/i18n.md, \"On the phone\").",
    "package com.getinfinitary.kit",
    "",
    "/** The catalog's messages on Android: one function per message, in the app's language. */",
    "object PhoneMessages {",
    ...functions,
    "}",
    "",
  ].join("\n");
  files[`${ANDROID_KIT_RESOURCES}/PhoneMessageFills.generated.tsv`] = [...english]
    .map(([id, message]) => `${id}\t${placeholdersOf(message).join(",")}\t${message.kind === "plural" ? message.selector : ""}\n`)
    .join("");
  return files;
}

/** Every catalog checked and compiled: the compiled file's text, the panels' and the phone's files by path, and each problem found. */
export function compileCatalogs(sources: Record<string, string>, infoPlist?: string, shortcutsSwift?: string): {
  output: string;
  inline: string;
  translations: Record<string, string>;
  problems: string[];
  panels: Record<string, string>;
  phone: Record<string, string>;
  facts: Fact[];
} {
  const problems: string[] = [];
  const englishSource = sources[SOURCE_LANGUAGE];
  if (englishSource === undefined)
    return {
      output: "",
      inline: "",
      translations: {},
      problems: [`${CATALOG_DIR}/${SOURCE_LANGUAGE} is missing`],
      panels: {},
      phone: {},
      facts: [],
    };
  // Every compiled file lists the messages in name order, so a change adding one writes its own lines.
  const english: Catalog = new Map(
    [...parseCatalog(SOURCE_LANGUAGE, englishSource, problems)].sort(([a], [b]) => byName(a, b)),
  );
  for (const [id, message] of english) checkPluralForms(message, SOURCE_LANGUAGE, `${catalogFile(SOURCE_LANGUAGE, id)}: ${id}`, problems);
  const translations: [string, Catalog][] = [];
  for (const [tag, source] of Object.entries(sources).sort(([a], [b]) => a.localeCompare(b, "en"))) {
    if (tag === SOURCE_LANGUAGE) continue;
    if (isPseudoLanguage(tag)) {
      problems.push(`${CATALOG_DIR}/${tag}: ${tag} is compiled from English; remove the folder`);
      continue;
    }
    try {
      new Intl.Locale(tag);
    } catch {
      problems.push(`${CATALOG_DIR}/${tag}: ${tag} is not a language tag`);
      continue;
    }
    const catalog = parseCatalog(tag, source, problems);
    checkTranslation(tag, catalog, english, problems);
    translations.push([tag, catalog]);
  }
  const pseudo: [string, Catalog][] = PSEUDO_LANGUAGES.map((tag) => [
    tag,
    new Map([...english].map(([id, message]) => [id, pseudoMessage(tag, message)])),
  ]);
  const languages = [...translations, ...pseudo];
  const shared = [...english].filter(([id]) => panelOf(id) === undefined && !isPhoneOwn(id));
  const output = [
    "// Generated by scripts/generate-messages.ts from src/shared/i18n/messages/; never edit by hand.",
    "// Run `node scripts/generate-messages.ts` after changing a catalog (docs/i18n.md).",
    'import { currentLanguage } from "./current.ts";',
    'import { formatNumber, pluralCategory } from "./format.ts";',
    'import { type Fills, type Translation, translated } from "./translations.ts";',
    "",
    "/** The languages the catalog has: English, each translation, then the pseudo-languages. */",
    `export const CATALOG_LANGUAGES = ${JSON.stringify([SOURCE_LANGUAGE, ...languages.map(([tag]) => tag)])} as const;`,
    "",
    "/**",
    " * Each language's own module but English's, which this module holds: a process",
    " * loads one only once it speaks that language (`loadLanguage`, docs/i18n.md, \"The catalog\").",
    " */",
    "export const TRANSLATIONS: Readonly<Record<string, () => Promise<{ default: Translation }>>> = {",
    ...languages.map(([tag]) => `  ${JSON.stringify(tag)}: () => import(${JSON.stringify(`./${translationFile(tag)}`)}),`),
    "};",
    "",
    "const NO_FILLS: Fills = {};",
    "",
    ...shared.map(([id, message]) => `${sharedFunction(id, message)}\n`),
    // One message per line in both tables (INF-4334): the phone's card and panel hosts bundle them as written, so two
    // changes adding different messages write different lines of a committed host, never the same long line.
    "/** Every message by its name, for words saved as a fact and worded when shown (docs/i18n.md, \"Saved facts\"). */",
    "export const MESSAGES = {",
    ...shared.map(([id]) => `  ${id},`),
    "} as const;",
    "",
    "/** The name of a message in the catalog. */",
    "export type MessageName = keyof typeof MESSAGES;",
    "",
    "/** What each message fills, its plural count included: a saved fact missing one is shown as saved. */",
    "export const MESSAGE_FILLS: Record<MessageName, readonly string[]> = {",
    ...shared.map(([id, message]) => `  ${JSON.stringify(id)}: ${JSON.stringify(placeholdersOf(message))},`),
    "};",
    "",
  ].join("\n");
  const tables = output.slice(output.indexOf("/** Every message by its name"));
  // The catalog as one module, every language in each message: what the frame realm's lib and the phone's hosts
  // bundle (`inlineCatalogPlugin`), since a build of their own keeps only the messages they call.
  const inline = [
    "// Generated by scripts/generate-messages.ts from src/shared/i18n/messages/; never edit by hand.",
    "// Run `node scripts/generate-messages.ts` after changing a catalog (docs/i18n.md).",
    'import { currentLanguage } from "./current.ts";',
    'import { formatNumber, pluralCategory } from "./format.ts";',
    "",
    "/** The languages the catalog has: English, each translation, then the pseudo-languages. */",
    `export const CATALOG_LANGUAGES = ${JSON.stringify([SOURCE_LANGUAGE, ...languages.map(([tag]) => tag)])} as const;`,
    "",
    "/** Every language is in this module already, so none loads. */",
    "export const TRANSLATIONS = {};",
    "",
    ...shared.map(([id, message]) => `${compiledFunction(id, message, languages)}\n`),
    tables,
  ].join("\n");
  const translatedModules = Object.fromEntries(
    languages.map(([tag, catalog]) => [tag, translationModule(tag, catalog, shared)]),
  );
  const panels: Record<string, string> = {};
  for (const panel of Object.keys(APP_PANEL_PREFIXES)) {
    const own = [...english].filter(([id]) => panelOf(id) === panel);
    if (!own.length) continue;
    panels[panelMessagesPath(panel)] = panelModule(panel, own, languages);
  }
  // The phone takes every message: the shared ones a saved fact may name, its own, and a panel's own that the
  // phone's generated words call, such as the Tasks panel's row words. Its parity fixture replays the shared ones.
  const sharedCatalog: Catalog = new Map(shared);
  const phone: Record<string, string> = { [PHONE_MESSAGES_PATH]: phoneMessagesSwift(english) };
  // The phone ships every language the catalog has, the pseudo-languages aside, as the desktop does.
  const catalogs = new Map<string, Catalog>([[SOURCE_LANGUAGE, english], ...translations]);
  checkInfoPlist(english, [...catalogs.keys()], infoPlist, problems);
  for (const [tag, catalog] of catalogs) {
    const files = appleStringFiles(catalog, english);
    phone[`${phoneStringsDir(tag)}/Localizable.strings`] = files.strings;
    phone[`${phoneStringsDir(tag)}/Localizable.stringsdict`] = files.stringsdict;
    phone[phoneInfoPlistStrings(tag)] = infoPlistStrings(catalog, english);
    phone[phoneAppStrings(tag, "Localizable")] = appStrings(
      PHONE_APP_INTENT_MESSAGES.map((id) => [id, plainWords(catalog.get(id) ?? english.get(id))]),
    );
    phone[phoneAppStrings(tag, "AppShortcuts")] = appStrings(
      PHONE_SHORTCUT_PHRASES.map((id) => [phrase(english.get(id)), phrase(catalog.get(id) ?? english.get(id))]),
    );
  }
  checkShortcutPhrases(english, shortcutsSwift, problems);
  Object.assign(phone, androidMessageFiles(english, catalogs));
  return {
    output,
    inline,
    translations: translatedModules,
    problems,
    panels,
    phone,
    facts: phoneWordsFacts(sharedCatalog),
  };
}

/**
 * The permission prompts in one language, as `InfoPlist.strings` writes them:
 * each Info.plist key with its message's words. iOS shows them in the phone's
 * language when it asks.
 */
function infoPlistStrings(catalog: Catalog, english: Catalog): string {
  const lines = Object.entries(PHONE_INFO_PLIST_MESSAGES).map(([key, id]) => {
    const message = catalog.get(id) ?? english.get(id);
    const words = message?.kind === "text" ? message.parts.map((part) => ("text" in part ? part.text : "")).join("") : "";
    return `${stringsQuoted(key)} = ${stringsQuoted(words)};`;
  });
  return [
    "/* Generated by scripts/generate-messages.ts from src/shared/i18n/messages/; never edit by hand. */",
    ...lines,
    "",
  ].join("\n");
}

/** A plain message's words; a blank keeps its name in braces. */
function plainWords(message: Message | undefined): string {
  if (message?.kind !== "text") return "";
  return message.parts.map((part) => ("text" in part ? part.text : `{${part.placeholder}}`)).join("");
}

/** A phrase as iOS keys it: the app's name blank written `${applicationName}`. */
const phrase = (message: Message | undefined) => plainWords(message).replace("{app}", "${applicationName}");

/** One of the app's own string tables: each key with its words. */
function appStrings(entries: readonly (readonly [string, string])[]): string {
  return [
    "/* Generated by scripts/generate-messages.ts from src/shared/i18n/messages/; never edit by hand. */",
    ...entries.map(([key, words]) => `${stringsQuoted(key)} = ${stringsQuoted(words)};`),
    "",
  ].join("\n");
}

/**
 * Each fixed Shortcuts message is plain words, a phrase with exactly one `{app}` blank, and the Swift types each phrase
 * as the catalog's English, with `\(.applicationName)` for the blank, so iOS finds every translation at its key.
 */
function checkShortcutPhrases(english: Catalog, swift: string | undefined, problems: string[]): void {
  for (const id of PHONE_APP_INTENT_MESSAGES) {
    const message = english.get(id);
    if (!message || message.kind !== "text" || message.parts.some((part) => !("text" in part)))
      problems.push(`${catalogFile(SOURCE_LANGUAGE, id)}: ${id} must be plain words with no blank, for the Shortcuts actions`);
  }
  for (const id of PHONE_SHORTCUT_PHRASES) {
    const message = english.get(id);
    const blanks = message?.kind === "text" ? message.parts.filter((part) => !("text" in part)) : [];
    if (message?.kind !== "text" || blanks.length !== 1 || !("placeholder" in blanks[0]!) || blanks[0].placeholder !== "app") {
      problems.push(`${catalogFile(SOURCE_LANGUAGE, id)}: ${id} must be words with one {app} blank, a Shortcuts phrase`);
      continue;
    }
    if (swift === undefined) continue;
    const typed = plainWords(message).replace("{app}", "\\(.applicationName)");
    if (!swift.includes(`"${typed}"`))
      problems.push(`${PHONE_SHORTCUTS_SWIFT}: a phrase must read as ${catalogFile(SOURCE_LANGUAGE, id)}'s ${id}: "${typed}"`);
  }
}

/**
 * Each permission prompt's message is plain words, and Info.plist's English is that message's, so the two never drift
 * apart; and Info.plist's `CFBundleLocalizations` names exactly the languages the phone ships, in the catalog's order,
 * so iOS offers each on the app's page in its Settings.
 */
function checkInfoPlist(english: Catalog, tags: readonly string[], plist: string | undefined, problems: string[]): void {
  if (plist === undefined) return;
  const listed = plist.match(/<key>CFBundleLocalizations<\/key>\s*<array>((?:\s*<string>[^<]*<\/string>)*)\s*<\/array>/)?.[1];
  const named = [...(listed ?? "").matchAll(/<string>([^<]*)<\/string>/g)].map((match) => match[1]);
  if (named.join(",") !== tags.join(","))
    problems.push(`${PHONE_INFO_PLIST}: CFBundleLocalizations must list ${tags.join(", ")}, the languages the phone ships`);
  for (const [key, id] of Object.entries(PHONE_INFO_PLIST_MESSAGES)) {
    const message = english.get(id);
    if (!message || message.kind !== "text" || message.parts.some((part) => !("text" in part))) {
      problems.push(`${catalogFile(SOURCE_LANGUAGE, id)}: ${id} must be plain words with no blank, for ${key} in ${PHONE_INFO_PLIST}`);
      continue;
    }
    const words = message.parts.map((part) => ("text" in part ? part.text : "")).join("");
    const xml = xmlEscaped(words).replace(/"/g, "&quot;");
    const found = plist.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`))?.[1];
    if (found !== xmlEscaped(words) && found !== xml)
      problems.push(`${PHONE_INFO_PLIST}: ${key} must read as ${catalogFile(SOURCE_LANGUAGE, id)}'s ${id}`);
  }
}

/**
 * An app panel's own messages as a module that imports nothing: the language
 * is the one its frame's document is born with (`lang`), English where there
 * is no document, as when a journey reads the words in Node; numbers and
 * plural forms follow that language as `src/shared/i18n/format.ts` writes them.
 */
function panelModule(panel: string, own: [string, Message][], languages: [string, Catalog][]): string {
  const formatTags = Object.fromEntries(
    [SOURCE_LANGUAGE, ...languages.map(([tag]) => tag)].map((tag) => [tag, languageFormatTag(tag)]),
  );
  const functions = own.map(([id, message]) => `${compiledFunction(id, message, languages)}\n`);
  // Only the helpers the panel's messages call, so a panel with no number or plural keeps none unused.
  const uses = (helper: string) => functions.some((text) => text.includes(`${helper}(`));
  const numbers = uses("formatNumber");
  const plurals = uses("pluralCategory");
  return [
    "// Generated by scripts/generate-messages.ts from src/shared/i18n/messages/; never edit by hand.",
    `// The ${panel} panel's own messages, named \`${APP_PANEL_PREFIXES[panel]}…\` (docs/i18n.md, "The app's own panels").`,
    "",
    ...(numbers || plurals
      ? [
          "/** Each catalog language's locale for numbers and plural forms (`languageFormatTag`). */",
          `const FORMAT_TAGS: Readonly<Record<string, string>> = ${JSON.stringify(formatTags)};`,
          "",
        ]
      : []),
    "/** The language the panel's frame document speaks, English with no document. */",
    "function currentLanguage(): string {",
    '  return (typeof document === "undefined" ? "" : document.documentElement.lang) || "en";',
    "}",
    "",
    ...(numbers
      ? [
          "function formatNumber(value: number): string {",
          '  return value.toLocaleString(FORMAT_TAGS[currentLanguage()] ?? "en-US");',
          "}",
          "",
        ]
      : []),
    ...(plurals
      ? [
          "function pluralCategory(count: number, locale = FORMAT_TAGS[currentLanguage()] ?? \"en-US\"): Intl.LDMLPluralRule {",
          "  return new Intl.PluralRules(locale).select(count);",
          "}",
          "",
        ]
      : []),
    ...functions,
  ].join("\n");
}

/** Each language's catalog files: its area files' text by area, by language. */
export type CatalogFiles = Record<string, Record<string, string>>;

/**
 * Every language's area files, and any file left from before the catalogs
 * were folders (`messages/<tag>.json`), which `scripts/move-catalogs.ts`
 * folds into its language's folder.
 */
export function readCatalogFiles(root = "."): { files: CatalogFiles; strays: string[] } {
  const dir = join(root, CATALOG_DIR);
  const files: CatalogFiles = {};
  const strays: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => byName(a.name, b.name))) {
    if (entry.isDirectory()) {
      files[entry.name] = Object.fromEntries(
        readdirSync(join(dir, entry.name))
          .filter((name) => name.endsWith(".json"))
          .sort(byName)
          .map((name) => [name.slice(0, -".json".length), readFileSync(join(dir, entry.name, name), "utf8")]),
      );
    } else if (entry.name.endsWith(".json")) strays.push(`${CATALOG_DIR}/${entry.name}`);
  }
  return { files, strays };
}

export function joinCatalogFiles(files: CatalogFiles): {
  catalogs: Record<string, Record<string, unknown>>;
  problems: string[];
} {
  const catalogs: Record<string, Record<string, unknown>> = {};
  const problems: string[] = [];
  for (const [tag, areas] of Object.entries(files)) {
    const messages: Record<string, unknown> = {};
    for (const [area, text] of Object.entries(areas)) {
      const file = `${CATALOG_DIR}/${tag}/${area}.json`;
      let entries: unknown;
      try {
        entries = JSON.parse(text);
      } catch (error) {
        problems.push(`${file}: not JSON (${(error as Error).message})`);
        continue;
      }
      if (!entries || typeof entries !== "object" || Array.isArray(entries)) {
        problems.push(`${file}: an area file is one object of messages by name`);
        continue;
      }
      for (const [id, value] of Object.entries(entries)) {
        if (id in messages) problems.push(`${file}: ${id} is in another file too; keep it once, in ${catalogFile(tag, id)}`);
        messages[id] = value;
      }
    }
    catalogs[tag] = messages;
  }
  return { catalogs, problems };
}

/** Each language's catalog as the one JSON text `compileCatalogs` reads. */
export function readCatalogs(root = "."): Record<string, string> {
  const { catalogs } = joinCatalogFiles(readCatalogFiles(root).files);
  return Object.fromEntries(Object.entries(catalogs).map(([tag, messages]) => [tag, JSON.stringify(messages)]));
}

/**
 * A language's messages as the compiler lays them out: one file per area,
 * each one JSON object with its messages in name order, so two changes that
 * add different messages write different lines (docs/i18n.md, "The catalog").
 */
export function catalogLayout(messages: Record<string, unknown>): Record<string, string> {
  const areas: Record<string, Record<string, unknown>> = {};
  for (const id of Object.keys(messages).sort(byName)) {
    const area = areaOf(id);
    areas[area] ??= {};
    areas[area][id] = messages[id];
  }
  return Object.fromEntries(
    Object.entries(areas)
      .sort(([a], [b]) => byName(a, b))
      .map(([area, entries]) => [area, `${JSON.stringify(entries, null, 2)}\n`]),
  );
}

export function layoutProblems(files: CatalogFiles, strays: string[] = []): string[] {
  const problems = strays.map(
    (path) => `${path}: each language's catalog is a folder of area files now; run node scripts/move-catalogs.ts`,
  );
  const joined = joinCatalogFiles(files);
  problems.push(...joined.problems);
  for (const [tag, areas] of Object.entries(files)) {
    const wanted = catalogLayout(joined.catalogs[tag] ?? {});
    for (const [area, text] of Object.entries(areas)) {
      const file = `${CATALOG_DIR}/${tag}/${area}.json`;
      let entries: Record<string, unknown>;
      try {
        entries = JSON.parse(text) as Record<string, unknown>;
      } catch {
        continue;
      }
      const strangers = Object.keys(entries ?? {}).filter((id) => areaOf(id) !== area);
      for (const id of strangers)
        problems.push(`${file}: ${id} belongs in ${catalogFile(tag, id)}; run node scripts/generate-messages.ts`);
      if (!strangers.length && wanted[area] !== text)
        problems.push(
          `${file}: keep its messages in name order, as the compiler writes them; run node scripts/generate-messages.ts`,
        );
    }
  }
  return problems;
}

export function writeCatalogLayout(root: string, tag: string, messages: Record<string, unknown>): void {
  const dir = join(root, CATALOG_DIR, tag);
  mkdirSync(dir, { recursive: true });
  const wanted = catalogLayout(messages);
  for (const name of readdirSync(dir)) {
    if (name.endsWith(".json") && !(name.slice(0, -".json".length) in wanted)) rmSync(join(dir, name));
  }
  for (const [area, text] of Object.entries(wanted)) writeIfChanged(join(dir, `${area}.json`), text);
}

/** A glossary's Terms row's English term, the name it is kept in order by. */
function termOf(row: string): string {
  return (row.split(/(?<!\\)\|/)[1] ?? "").trim().toLowerCase();
}

/**
 * A glossary with its Terms rows in name order by their English term, so two
 * changes that add different terms write different lines.
 */
export function sortedGlossary(text: string): string {
  const lines = text.split("\n");
  const header = lines.findIndex((line, at) => line.startsWith("|") && /^\|\s*-/.test(lines[at + 1] ?? ""));
  if (header === -1) return text;
  const start = header + 2;
  let end = start;
  while (end < lines.length && lines[end]?.startsWith("|")) end++;
  const rows = lines
    .slice(start, end)
    .sort((a, b) => byName(termOf(a), termOf(b)) || byName(a, b));
  return [...lines.slice(0, start), ...rows, ...lines.slice(end)].join("\n");
}

export function readGlossaries(root = "."): Record<string, string> {
  const dir = join(root, GLOSSARY_DIR);
  if (!existsSync(dir)) return {};
  return Object.fromEntries(
    readdirSync(dir)
      .filter((name) => name.endsWith(".md") && name !== "README.md")
      .sort(byName)
      .map((name) => [`${GLOSSARY_DIR}/${name}`, readFileSync(join(dir, name), "utf8")]),
  );
}

export function glossaryProblems(glossaries: Record<string, string>): string[] {
  return Object.entries(glossaries)
    .filter(([, text]) => sortedGlossary(text) !== text)
    .map(
      ([path]) =>
        `${path}: keep the Terms rows in name order by their English term; run node scripts/generate-messages.ts`,
    );
}

/**
 * Writes a file only when its text changed, through a file of its own
 * renamed into place, so two runs side by side, as the typecheck and the
 * tests can be, never read a half-written file.
 */
function writeIfChanged(path: string, text: string): void {
  try {
    if (readFileSync(path, "utf8") === text) return;
  } catch {}
  mkdirSync(dirname(path), { recursive: true });
  const partial = `${path}.${process.pid}.partial`;
  writeFileSync(partial, text);
  renameSync(partial, path);
}

/**
 * Writes the desktop's compiled modules, the shared one and each app
 * panel's, and removes a panel's once it has no messages. They are built,
 * never committed, so every entry that reads them writes them first:
 * install, the typecheck, the tests' and the build's configurations
 * (docs/i18n.md, "The catalog").
 */
export function writeCompiledMessages(root = "."): void {
  writeCompiled(root, compileCatalogs(readCatalogs(root)));
}

/**
 * Gives a build of its own the catalog as one module, every language in
 * each message, in place of the shared module and its translations: the
 * frame realm's lib (scripts/frame-lib.ts) and the phone's hosts
 * (scripts/generate-phone-cards.ts) keep only the messages they call, and
 * word them in their document's language at once, with nothing to load.
 */
export function inlineCatalogPlugin(root: string): { name: string; enforce: "pre"; load(id: string): string | undefined } {
  const compiled = join(root, COMPILED_PATH);
  let inline: string | undefined;
  return {
    name: "inline-catalog",
    enforce: "pre",
    load(id) {
      if (id.split("?")[0] !== compiled) return undefined;
      inline ??= compileCatalogs(readCatalogs(root)).inline;
      return inline;
    },
  };
}

function writeCompiled(
  root: string,
  compiled: { output: string; translations: Record<string, string>; panels: Record<string, string> },
): void {
  if (!compiled.output) return;
  for (const [tag, text] of Object.entries(compiled.translations))
    writeIfChanged(join(root, dirname(COMPILED_PATH), translationFile(tag)), text);
  // The shared module after the translations it names, so a reader never finds one missing.
  writeIfChanged(join(root, COMPILED_PATH), compiled.output);
  const kept = new Set(Object.keys(compiled.translations).map((tag) => `${tag}.generated.ts`));
  for (const name of existsSync(join(root, TRANSLATIONS_DIR)) ? readdirSync(join(root, TRANSLATIONS_DIR)) : [])
    if (name.endsWith(".generated.ts") && !kept.has(name)) rmSync(join(root, TRANSLATIONS_DIR, name), { force: true });
  for (const [path, text] of Object.entries(compiled.panels)) writeIfChanged(join(root, path), text);
  for (const panel of Object.keys(APP_PANEL_PREFIXES)) {
    const path = panelMessagesPath(panel);
    if (!(path in compiled.panels)) rmSync(join(root, path), { force: true });
  }
}

/** A saved fact, as `src/shared/i18n/said.ts` shapes it, with a list fill named by its messages until `saidList` shapes it. */
type Fact = { m: string; a?: Record<string, string | number | Fact | { list: [string, ...string[]] }> };

/**
 * The saved facts the phone's parity test words (docs/i18n.md, "On the
 * phone"): every message with a distinct fill in each blank, each plural one
 * at counts that pick different forms and group digits, one message filling
 * a blank with another and with lists of two and three others (`saidList`),
 * and two facts no catalog can word.
 */
function phoneWordsFacts(english: Catalog): Fact[] {
  const facts: Fact[] = [];
  for (const [id, message] of english) {
    const blanks = placeholdersOf(message);
    const selector = message.kind === "plural" ? message.selector : undefined;
    for (const count of selector ? [0, 1, 2, 1234] : [0]) {
      const a = Object.fromEntries(blanks.map((blank) => [blank, blank === selector ? count : `‹${blank}›`]));
      facts.push(blanks.length ? { m: id, a } : { m: id });
    }
  }
  const lone = [...english].find(([, message]) => message.kind === "text" && placeholdersOf(message).length === 1);
  const bare = [...english].filter(([, message]) => placeholdersOf(message).length === 0).slice(0, 3);
  if (lone && bare.length === 3) {
    const [blank] = placeholdersOf(lone[1]);
    const [one, two, three] = bare.map(([id]) => id) as [string, string, string];
    facts.push(
      { m: lone[0], a: { [blank as string]: { m: one } } },
      { m: lone[0], a: { [blank as string]: { list: [one, two] } } },
      { m: lone[0], a: { [blank as string]: { list: [one, two, three] } } },
      { m: lone[0] },
    );
  }
  facts.push({ m: "notInTheCatalog" });
  return facts;
}

/** The parity fixture: each fact with the desktop's own English for it, or null where the desktop words nothing. */
async function phoneWordsFixture(facts: Fact[]): Promise<string> {
  // A computed path, so the build's and the tests' configurations, which bundle this module to call
  // `writeCompiledMessages`, never bundle said.ts and the compiled module it reads before it is written.
  const said = new URL("../src/shared/i18n/said.ts", import.meta.url).href;
  const { saidList, wordSaid } = (await import(/* @vite-ignore */ said)) as typeof import("../src/shared/i18n/said.ts");
  const shaped = facts.map(({ m, a }) => {
    if (!a) return { m };
    const fills = Object.entries(a).map(([blank, fill]) => {
      if (typeof fill !== "object" || !("list" in fill)) return [blank, fill];
      return [blank, saidList(fill.list as Parameters<typeof saidList>[0])];
    });
    return { m, a: Object.fromEntries(fills) };
  });
  const cases = shaped.map((said) => ({ said, words: wordSaid(said as Parameters<typeof wordSaid>[0]) ?? null }));
  return `[\n${cases.map((entry) => `  ${JSON.stringify(entry)}`).join(",\n")}\n]\n`;
}

/**
 * Every committed file of the phone's side by its path: the string files and
 * typed messages of both phones, and each phone's parity fixture. The fixture
 * words facts with the desktop's compiled modules, so write those first.
 */
export async function phoneFiles(compiled: ReturnType<typeof compileCatalogs>): Promise<Record<string, string>> {
  if (!compiled.output) return {};
  const fixture = await phoneWordsFixture(compiled.facts);
  return { ...compiled.phone, [PHONE_WORDS_FIXTURE]: fixture, [`${ANDROID_APP_FIXTURES}/PhoneWords.generated.json`]: fixture };
}

async function main(): Promise<void> {
  if (process.argv.includes("--compiled")) {
    writeCompiledMessages();
  } else {
    const checking = process.argv.includes("--check");
    const phoneOnly = process.argv.includes("--phone");
    let { files, strays } = readCatalogFiles();
    let glossaries = readGlossaries();
    if (!checking) {
      // Judged as laid out, so `--phone` writes the phone's files exactly when the bare run would.
      const joined = joinCatalogFiles(files);
      if (!joined.problems.length)
        files = Object.fromEntries(
          Object.entries(joined.catalogs).map(([tag, messages]) => [tag, catalogLayout(messages)]),
        );
      glossaries = Object.fromEntries(Object.entries(glossaries).map(([path, text]) => [path, sortedGlossary(text)]));
      if (!phoneOnly) {
        if (!joined.problems.length)
          for (const [tag, messages] of Object.entries(joined.catalogs)) writeCatalogLayout(".", tag, messages);
        for (const [path, text] of Object.entries(glossaries)) writeIfChanged(path, text);
      }
    }
    const compiled = compileCatalogs(
      readCatalogs(),
      readFileSync(PHONE_INFO_PLIST, "utf8"),
      readFileSync(PHONE_SHORTCUTS_SWIFT, "utf8"),
    );
    const problems = [...layoutProblems(files, strays), ...glossaryProblems(glossaries), ...compiled.problems];
    // The desktop's modules are built, never committed: written in every mode, before the fixture words facts with them.
    writeCompiled(".", compiled);
    const phone = await phoneFiles(compiled);
    for (const [path, text] of Object.entries(phone)) {
      if (checking) {
        let current = "";
        try {
          current = readFileSync(path, "utf8");
        } catch {}
        if (current !== text) problems.push(`${path} is out of step; run node scripts/generate-messages.ts`);
      } else if (!problems.length) {
        writeIfChanged(path, text);
      }
    }
    if (problems.length && phoneOnly) {
      // A batch's next step, scripts/languages-check.sh, names them beside every other language check's.
      console.log("The catalogs have a problem, so the phone's files stay as they are; --check names it.");
    } else if (problems.length) {
      printErrors(problems, { title: "Message catalogs" });
      process.exitCode = 1;
    }
  }
}

// Called, not awaited at the top level: the build's and the tests' configurations import this module.
if (process.argv[1] === fileURLToPath(import.meta.url))
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
