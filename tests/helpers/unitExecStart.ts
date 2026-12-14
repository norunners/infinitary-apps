/**
 * The words of a systemd unit's `ExecStart=`, unquoted as systemd reads the
 * double-quoted words the app's own units write (`unitWord`,
 * src/core/helper/background.ts): the command line the started process gets.
 */
export function execStart(unit: string): string[] {
  return execWords(unit, "ExecStart");
}

/**
 * The double-quoted words of one of a unit's command lines, such as
 * `ExecStopPost=`, unquoted the same way; a word the app writes bare, such
 * as `/bin/sh`, is not among them.
 */
export function execWords(unit: string, key: string): string[] {
  const line = new RegExp(`^${key}=(.*)$`, "m").exec(unit)?.[1] ?? "";
  return [...line.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((match) =>
    (match[1] ?? "").replace(/\$\$/g, "$").replace(/\\(.)/g, "$1").replace(/%%/g, "%"),
  );
}
