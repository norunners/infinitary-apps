/**
 * Fills in the Ubuntu and Fedora packages' own updater
 * (packaging/linux/updater/infinitary-update): the package's version, the
 * release source's download base and the one root install. Each goes in as a
 * JSON string, which Python reads as the same string, so nothing in a value
 * can end its quotes. The package build (prepare-policy.mjs) and the checks
 * of the program (src/core/update/rootUpdater.program.test.ts) render it
 * the same way.
 */
export function renderUpdater(template, { version, downloadBase, installScript }) {
  // Every address the updater reads is under this base, so it must be an
  // HTTPS origin and nothing more.
  if (!/^https:\/\/[A-Za-z0-9.-]+(:[0-9]+)?\/$/.test(downloadBase))
    throw new Error(`the download base ${downloadBase} is not an https origin ending in /`);
  let out = template;
  for (const [name, value] of [
    ["VERSION", version],
    ["DOWNLOAD_BASE", downloadBase],
    ["INSTALL_SCRIPT", installScript],
  ]) {
    const slot = `"@${name}@"`;
    if (out.split(slot).length !== 2) throw new Error(`the updater names ${slot} other than once`);
    // A function, so `$` in the script is never read as a replacement pattern.
    out = out.replace(slot, () => JSON.stringify(value));
  }
  return out;
}
