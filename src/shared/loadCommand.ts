/**
 * The command in every crewmate's shell that declares a heavy run in its
 * computer's load line (docs/heavy-runs.md). It stands apart from `load.ts`,
 * which imports the whole message catalog: the journey config reads this name
 * through `scripts/heavy-run-place.ts`, Playwright compiles everything the
 * config imports, and on a cold cache, as on a fresh check machine, compiling
 * the catalog took most of a listing's time.
 */
export const LOAD_COMMAND = "infinitary-load-axi";
