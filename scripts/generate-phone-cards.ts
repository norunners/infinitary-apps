import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { build } from "vite";
import { openModuleRunner, REPO_ROOT } from "./moduleRunner.ts";
import { staleGeneratedFile } from "./github-errors.ts";
import { inlineCatalogPlugin } from "./generate-messages.ts";
import { ANDROID_ASSETS, ANDROID_WEBVIEW_TARGET } from "./phone-android.ts";

/**
 * INF-64 piece 4: bundle the actual desktop bridge/styles, not a second form implementation.
 * The bundle stays unminified (INF-3066): a readable file lets parallel changes to the card code merge line by line instead of conflicting on one long line.
 */
const directory = join(REPO_ROOT, "ios/Infinitary/InfinitaryApp/CardAssets");
/** The Android app's copy, built for the Android System WebView's Chromium (docs/android-build.md, "Generated files"). */
const androidDirectory = join(REPO_ROOT, ANDROID_ASSETS, "cards");
const check = process.argv.includes("--check");
function keep(name: string, contents: string | Buffer, into = directory) {
  const path = join(into, name);
  const bytes = Buffer.from(contents);
  if (check) {
    if (!readFileSync(path).equals(bytes)) throw staleGeneratedFile(relative(REPO_ROOT, path), "node scripts/generate-phone-cards.ts");
  } else { mkdirSync(into, { recursive: true }); writeFileSync(path, bytes); }
}
/** One parent page's script, bundled from its entry as one readable classic script. */
async function bundle(entry: string, name: string, file: string, target = "safari18", into = directory) {
  const result = await build({
    configFile: false, root: REPO_ROOT, logLevel: "error",
    // A host words every language at once from one script, so it bundles the catalog whole (docs/i18n.md, "The catalog").
    plugins: [inlineCatalogPlugin(REPO_ROOT)],
    resolve: { alias: { "@shared": join(REPO_ROOT, "src/shared") } },
    build: { write: false, minify: false, target, lib: {
      entry: join(REPO_ROOT, "ios/Infinitary/CardRuntime", entry), name, formats: ["iife"],
    } },
  });
  if (Array.isArray(result) && result[0]?.output[0]?.type === "chunk") keep(file, result[0].output[0].code, into);
  else throw new Error(`The phone bundle ${file} produced no script`);
}
await bundle("cardHost.ts", "PhoneCardHost", "CardHost.generated.js");
// INF-3830 piece 2: the parent page of each of the captain's panels, built from the desktop's frame controller.
await bundle("panelHost.ts", "PhonePanelHost", "PanelHost.generated.js");
await bundle("cardHost.ts", "PhoneCardHost", "CardHost.generated.js", ANDROID_WEBVIEW_TARGET, androidDirectory);
await bundle("panelHost.ts", "PhonePanelHost", "PanelHost.generated.js", ANDROID_WEBVIEW_TARGET, androidDirectory);
const runner = await openModuleRunner();
try {
  const { frameFontFileNames } = await runner.import<{ frameFontFileNames(): string[] }>(join(REPO_ROOT, "src/renderer/src/plugins/frames/frameStylesheet.ts"));
  for (const name of frameFontFileNames())
    for (const into of [directory, androidDirectory]) keep(name, readFileSync(join(REPO_ROOT, "src/renderer/src/design/assets/fonts", name)), into);
} finally { await runner.close(); }
