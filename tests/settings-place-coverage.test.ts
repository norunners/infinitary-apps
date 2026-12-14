import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
import { expect, it } from "vitest";
import {
  SETTINGS_PLACES,
  SETTINGS_ROW_FAMILIES,
  SETTINGS_ROWS_WITHOUT_PLACES,
} from "../src/shared/settingsPlaces";

function settingAttribute(
  node: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
  name: string,
): ts.Node | undefined {
  const attribute = node.attributes.properties.find(
    (prop): prop is ts.JsxAttribute =>
      ts.isJsxAttribute(prop) && ts.isIdentifier(prop.name) && prop.name.text === name,
  );
  const value = attribute?.initializer;
  return value && ts.isJsxExpression(value) ? value.expression : value;
}

it("keeps Settings row declarations and their places in sync (approved plan for #385)", () => {
  const places = new Set(SETTINGS_PLACES.map(({ item }) => item));
  const withoutPlaces = new Set<string>(SETTINGS_ROWS_WITHOUT_PLACES);
  const drawn = new Set<string>();
  const families = new Set<string>();
  const errors: string[] = [];

  for (const file of readdirSync("src/renderer/src/settings", {
    encoding: "utf8",
    recursive: true,
  })) {
    if (!file.endsWith(".tsx") || file.endsWith(".test.tsx")) continue;
    const path = `src/renderer/src/settings/${file}`;
    const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest);

    function visit(node: ts.Node): void {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        if (ts.isIdentifier(node.tagName) && node.tagName.text === "SettingRow") {
          const id = settingAttribute(node, "id");
          const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
          const at = `${path}:${line + 1}`;
          if (id && (ts.isStringLiteral(id) || ts.isNoSubstitutionTemplateLiteral(id)) && id.text) {
            drawn.add(id.text);
            if (!places.has(id.text) && !withoutPlaces.has(id.text)) {
              errors.push(`${at}: row ${id.text} is missing from settingsPlaces.ts`);
            }
          } else if (
            id &&
            ts.isTemplateExpression(id) &&
            id.templateSpans.length === 1 &&
            id.templateSpans[0]?.literal.text === "" &&
            Object.hasOwn(SETTINGS_ROW_FAMILIES, id.head.text)
          ) {
            const prefix = id.head.text;
            families.add(prefix);
            for (const suffix of SETTINGS_ROW_FAMILIES[prefix] ?? []) {
              const item = prefix + suffix;
              drawn.add(item);
              if (!places.has(item)) errors.push(`${at}: family row ${item} has no Settings place`);
            }
          } else {
            errors.push(
              `${at}: give SettingRow a literal id or a template with a registered prefix`,
            );
          }
        } else {
          // A named place may land on a whole box, not only a SettingRow.
          const anchor = settingAttribute(node, "data-setting");
          if (anchor && ts.isStringLiteral(anchor)) drawn.add(anchor.text);
        }
      }
      ts.forEachChild(node, visit);
    }

    visit(source);
  }

  for (const item of [...places, ...withoutPlaces]) {
    if (!drawn.has(item)) errors.push(`settingsPlaces.ts: ${item} has no Settings row or box`);
  }
  for (const prefix of Object.keys(SETTINGS_ROW_FAMILIES)) {
    if (!families.has(prefix)) errors.push(`settingsPlaces.ts: no Settings row uses ${prefix}`);
  }

  expect(errors.sort()).toEqual([]);
});
