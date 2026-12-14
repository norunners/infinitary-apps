import { readFileSync } from "node:fs";
import { join } from "node:path";
import { publishDownloads, ReleaseStorage } from "./release-storage.mjs";

// INF-1620: finalized private-record bytes become immutable downloads before any feed moves.
// The release workflow runs its own copy, but the destination stays the release
// source's, the one its app reads and the fetch-back checks (docs/alpha.md).
const configuration = JSON.parse(readFileSync("packaging/release-source.json", "utf8"));
const version = process.env.VERSION;
if (!/^\d+\.\d+\.\d+(?:-alpha\.\d+)?$/.test(version ?? "")) throw new Error("Invalid release version");
const storage = ReleaseStorage.fromEnvironment();
const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
};
const linux = required("LINUX_DIRECTORY");
const files = [required("DIST_ZIP"), required("DIST_DMG")];
// The release's Windows installer and the zip of the same app, together (docs/windows.md).
if (process.env.DIST_WINDOWS || process.env.DIST_WINDOWS_ZIP) {
  if (!process.env.DIST_WINDOWS || !process.env.DIST_WINDOWS_ZIP) {
    throw new Error("A Windows release publishes the installer and the zip together");
  }
  files.push(process.env.DIST_WINDOWS, process.env.DIST_WINDOWS_ZIP);
}
const linuxNames = readFileSync(join(linux, "assets.txt"), "utf8").trim().split("\n");
for (const name of linuxNames) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) throw new Error("Invalid Linux asset name");
  files.push(join(linux, name));
}
// Every file goes at once and finishes whatever happens to another; the log then lists each in
// file order, since lines written while they ran interleave.
const results = await publishDownloads(storage, { version: version!, files, downloadBase: configuration.downloadBase });
const megabytes = (size: number) => (size / 1_000_000).toFixed(1);
for (const result of results) {
  if (result.error !== undefined) {
    console.error(`Not published: ${result.key}: ${result.error}`);
    continue;
  }
  const resumed = result.resumedAt.length
    ? `; the connection dropped and the read continued at byte ${result.resumedAt.join(", ")}`
    : "";
  console.log(
    `Verified unsigned download: ${result.key} (${megabytes(result.size)} MB; upload ${result.uploadSeconds}s, read-back ${result.readSeconds}s, ${result.resumedAt.length} resumed${resumed})`,
  );
}
const failed = results.filter((result) => result.error !== undefined);
if (failed.length) {
  console.error(`${failed.length} of ${results.length} downloads did not publish; a rerun keeps every file that did.`);
  process.exitCode = 1;
}
