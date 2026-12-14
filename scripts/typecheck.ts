import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { writeCompiledMessages } from "./generate-messages.ts";
import { heavyRunWords, takeHeavyRunPlace, thisRun } from "./heavy-run-place.ts";

const require = createRequire(import.meta.url);
const native = require("tsrs/package.json") as { optionalDependencies: Record<string, string> };

/** INF-641: select by published platform, never by the result of a failed check. */
export function checkerPackage(platform: string = process.platform, arch: string = process.arch) {
  const prefix = `@tsrs/${platform}-${arch}`;
  return Object.keys(native.optionalDependencies).some(
    (name) => name === prefix || name.startsWith(`${prefix}-`),
  )
    ? "tsrs"
    : "@tsrs/wasm";
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // The checker runs in this process, inside the hold the line measures. A run that only
  // rides a hold or has no line says nothing, so a caller that reads this check's output
  // for silence (tests/typecheck.test.ts) still sees a clean pass.
  await takeHeavyRunPlace("typecheck", {
    log: (line) => {
      if (line !== heavyRunWords.noLine && !line.startsWith("This run rides ")) console.error(line);
    },
    rerun: thisRun(),
  });
  // The catalogs' compiled modules are built, never committed (docs/i18n.md, "The catalog"):
  // this project's own, wherever the check runs from.
  writeCompiledMessages(fileURLToPath(new URL("..", import.meta.url)));
  const name = checkerPackage();
  const manifestPath = require.resolve(`${name}/package.json`);
  const manifest = require(manifestPath) as { bin: Record<string, string> };
  const bin = manifest.bin[name === "tsrs" ? "tsrs" : "tsrs-wasm"];
  if (!bin) throw new Error(`${name} has no checker command`);
  // The root has no files: build mode must visit all referenced projects.
  process.argv.splice(2, 0, "-b");
  // Run the package's own launcher in this process. It owns exit codes/signals;
  // a missing binary, diagnostic or crash never selects a second checker.
  await import(pathToFileURL(join(dirname(manifestPath), bin)).href);
}
