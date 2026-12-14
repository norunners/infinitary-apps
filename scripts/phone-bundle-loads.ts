/**
 * Outside issue #1308: the iPhone app and its widget closed at launch on every iOS before 26. Each required
 * `@rpath/libswiftCompatibilitySpan.dylib` and searched only `/usr/lib/swift`, which holds it from iOS 26 on, while the
 * copy Xcode put in the bundle's Frameworks folder sat where neither looked. No simulator a phone check runs is older
 * than iOS 26, so nothing launched there can see it; this reads the built bundle instead.
 *
 * Every required (not weak) `@rpath/` load of the app and of each extension must resolve, through that binary's own
 * runpaths, to a file inside the bundle. A runpath outside the bundle, such as `/usr/lib/swift`, does not count, since
 * what the system holds there depends on the iOS version the phone runs.
 */
import { execFile } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, normalize, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** One executable's `otool -l` text, named by its path inside the bundle. */
export type PhoneBinaryReading = { binary: string; loadCommands: string };

// Load commands dyld must satisfy or end the process. LC_LOAD_WEAK_DYLIB is the one it may skip.
const REQUIRED = new Set(["LC_LOAD_DYLIB", "LC_REEXPORT_DYLIB", "LC_LOAD_UPWARD_DYLIB", "LC_LAZY_LOAD_DYLIB"]);

type Slice = { arch: string; required: string[]; runpaths: string[] };

/** Splits `otool -l` text into its architectures (one unnamed slice for a thin binary) and reads each one's loads and runpaths. */
export function readLoadCommands(text: string): Slice[] {
  const slices: Slice[] = [];
  let slice: Slice | undefined;
  let command: string | undefined;
  for (const line of text.split("\n")) {
    const arch = /\(architecture ([^)]+)\):\s*$/.exec(line);
    if (arch || !slice) {
      slice = { arch: arch?.[1] ?? "", required: [], runpaths: [] };
      slices.push(slice);
      if (arch) continue;
    }
    const cmd = /^\s*cmd (\S+)/.exec(line);
    if (cmd) { command = cmd[1]; continue; }
    const value = /^\s*(?:name|path) (.+?) \(offset \d+\)\s*$/.exec(line);
    if (!value || !command) continue;
    if (command === "LC_RPATH") slice.runpaths.push(value[1]!);
    else if (REQUIRED.has(command)) slice.required.push(value[1]!);
  }
  return slices.filter((each) => each.required.length > 0 || each.runpaths.length > 0 || each.arch !== "");
}

/**
 * What each binary's required `@rpath/` loads would miss on a phone whose system holds none of them: one line per
 * load that no runpath of the same binary and architecture turns into a file in the bundle. `isFile` answers for a
 * path relative to the bundle's top.
 */
export function phoneBundleLoadGaps(readings: PhoneBinaryReading[], isFile: (inBundle: string) => boolean): string[] {
  const gaps: string[] = [];
  for (const { binary, loadCommands } of readings) {
    // On iOS the app's and each extension's executable sit at the top of their own bundle folder, and the loader of
    // an executable's own loads is the executable, so @executable_path and @loader_path both name its folder.
    const folder = dirname(binary);
    for (const { arch, required, runpaths } of readLoadCommands(loadCommands)) {
      for (const load of required) {
        if (!load.startsWith("@rpath/")) continue;
        const rest = load.slice("@rpath/".length);
        const tried = runpaths.map((runpath) => {
          const expanded = runpath.replace(/^@(executable|loader)_path(?=\/|$)/, folder);
          if (expanded.startsWith("/") || expanded.startsWith("@")) return undefined;
          const path = normalize(join(expanded, rest));
          return path === ".." || path.startsWith(`..${sep}`) ? undefined : path;
        });
        if (tried.some((path) => path !== undefined && isFile(path))) continue;
        gaps.push(`${binary}${arch ? ` (${arch})` : ""} requires ${load}, but its runpaths (${runpaths.join(", ") || "none"}) `
          + "reach no file in the bundle");
      }
    }
  }
  return gaps;
}

const run = (command: string, args: string[]) => new Promise<string>((resolveRun, reject) => {
  execFile(command, args, { maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
    if (error) reject(new Error(`${command} ${args.join(" ")} failed: ${error.message}\n${stderr}`));
    else resolveRun(stdout);
  });
});

/**
 * The app's own executable and each extension's, by their path inside the app bundle. Each bundle's executable is
 * named for its target, as its folder is (CFBundleExecutable is $(EXECUTABLE_NAME) in each Info.plist), which keeps
 * this to a file listing rather than a binary property list reader.
 */
function phoneExecutables(app: string): string[] {
  const executable = (folder: string, name: string) => {
    const path = join(folder, name.replace(/\.(app|appex)$/, ""));
    if (!existsSync(join(app, path))) throw new Error(`The phone app at ${app} holds no executable ${path}`);
    return path;
  };
  const found = [executable(".", basename(app))];
  const plugIns = join(app, "PlugIns");
  if (existsSync(plugIns)) {
    for (const name of readdirSync(plugIns).filter((each) => each.endsWith(".appex")).sort())
      found.push(executable(join("PlugIns", name), name));
  }
  return found;
}

/** Reads the built app at `app` and throws naming every required `@rpath/` load that reaches no file in it. */
export async function checkPhoneBundleLoads(app: string): Promise<string[]> {
  const top = resolve(app);
  const readings: PhoneBinaryReading[] = [];
  for (const binary of phoneExecutables(top))
    readings.push({ binary, loadCommands: await run("otool", ["-l", join(top, binary)]) });
  const gaps = phoneBundleLoadGaps(readings, (inBundle) => {
    const path = join(top, inBundle);
    return !relative(top, path).startsWith("..") && existsSync(path) && statSync(path).isFile();
  });
  if (gaps.length > 0) {
    throw new Error(`The phone app at ${app} would close at launch on an iOS that lacks these libraries:\n  ${gaps.join("\n  ")}\n`
      + "Add the bundle's Frameworks folder to the target's LD_RUNPATH_SEARCH_PATHS (docs/ios.md, \"Libraries the bundle carries\").");
  }
  return readings.map(({ binary }) => binary);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [app] = process.argv.slice(2);
  if (!app) throw new Error("Pass the built Infinitary.app to read");
  const binaries = await checkPhoneBundleLoads(app);
  console.log(`Every required @rpath load of ${binaries.join(", ")} resolves to a file in the bundle.`);
}
