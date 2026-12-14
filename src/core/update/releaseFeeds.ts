import { z } from "zod";
import { parseBuilds, WINDOWS_INSTALLER, WINDOWS_ZIP } from "./releaseBuilds";
import { PUBLIC_RELEASE_NAMES } from "./releaseSource";
import { advanceBuilds, advanceUpdateTargets, type Publication } from "./tapPublication";
import { buildDownloadUrl } from "./updateChannels";

const digest = z.string().regex(/^[0-9a-f]{64}$/);
const asset = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
const archiveSchema = z
  .object({ asset, sha256: digest, size: z.number().int().positive() })
  .strict();
export const releaseManifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    version: z.string(),
    sourceCommit: z.string().regex(/^[0-9a-f]{40}$/),
    zip: archiveSchema.extend({ sha512: z.string().regex(/^[A-Za-z0-9+/]{86}==$/) }).strict(),
    dmg: archiveSchema,
    /** The release's Windows installer, the one its Windows check tested (docs/windows.md). */
    windows: archiveSchema.optional(),
  })
  .strict();
export type ReleaseManifest = z.infer<typeof releaseManifestSchema>;

/** Standard electron-updater metadata, serialized as JSON (also valid YAML). */
export function macFeed(manifest: ReleaseManifest): string {
  const zip = manifest.zip;
  return `${JSON.stringify(
    {
      version: manifest.version,
      files: [
        {
          url: buildDownloadUrl(manifest.version, zip.asset, PUBLIC_RELEASE_NAMES),
          sha512: zip.sha512,
          size: zip.size,
        },
      ],
      path: buildDownloadUrl(manifest.version, zip.asset, PUBLIC_RELEASE_NAMES),
      sha512: zip.sha512,
      // electron-updater compares this with os.release(): Electron's macOS 12 floor is Darwin 21.
      minimumSystemVersion: "21.0.0",
    },
    null,
    2,
  )}\n`;
}

/** Where one version's own manifest sits in the release feed, beside the channel feeds. */
export function versionManifestUrl(feedUrl: string, version: string): URL {
  return new URL(`versions/${encodeURIComponent(version)}.json`, feedUrl);
}

/**
 * The update metadata for one exact version, from its own published
 * manifest (`versions/<version>.json`, docs/view.md "Following the home's
 * version"): the same metadata a channel feed would carry for it, with the
 * download address built from the configured release source and never read
 * from the network. Refuses a manifest that is not that version's.
 */
export function versionFeed(text: string, version: string): unknown {
  const manifest = releaseManifestSchema.parse(JSON.parse(text));
  if (manifest.version !== version)
    throw new Error("The published manifest does not describe the version asked for.");
  return JSON.parse(macFeed(manifest));
}

/** INF-640: verified immutable artifacts first, then one atomic, forward-only channel commit. */
export function releaseFeedFiles(options: {
  currentTargets?: unknown;
  currentBuilds?: unknown;
  previousManifest?: unknown;
  publication: Publication;
  manifest: ReleaseManifest;
  /** The Windows app zip, required with the installer (docs/windows.md). */
  windowsZip?: { asset: string; sha256: string };
}): { files: Record<string, string>; notes: string[] } {
  const manifest = releaseManifestSchema.parse(options.manifest);
  const publication = options.publication;
  const windowsZipName = `Infinitary-${manifest.version}-windows-x64.zip`;
  if (
    manifest.version !== publication.version ||
    manifest.sourceCommit !== publication.sourceCommit ||
    manifest.zip.asset !== publication.assetName ||
    manifest.zip.sha256 !== publication.sha256 ||
    !manifest.zip.asset.endsWith(".zip") ||
    !manifest.dmg.asset.endsWith(".dmg") ||
    (manifest.windows &&
      manifest.windows.asset !== `Infinitary-${manifest.version}-windows-x64-setup.exe`) ||
    Boolean(manifest.windows) !== Boolean(options.windowsZip) ||
    (options.windowsZip && options.windowsZip.asset !== windowsZipName)
  ) {
    throw new Error(
      "The installer manifest does not describe this publication's finalized artifacts.",
    );
  }
  if (
    options.previousManifest !== undefined &&
    JSON.stringify(releaseManifestSchema.parse(options.previousManifest)) !==
      JSON.stringify(manifest)
  ) {
    throw new Error("A published version's installer or updater bytes cannot change.");
  }
  const advanced = advanceUpdateTargets(options.currentTargets, publication, {
    tap: PUBLIC_RELEASE_NAMES,
  });
  const builds = advanceBuilds(options.currentBuilds, advanced, publication, PUBLIC_RELEASE_NAMES);
  if (!builds) throw new Error("A release must keep the Linux and paired-device downloads.");
  if (advanced.changed.length === 0 && options.previousManifest === undefined)
    throw new Error("The published version has no installer manifest.");
  const files: Record<string, string> = {};
  if (advanced.changed.length > 0) {
    for (const channel of advanced.changed) {
      files[channel === "stable" ? "latest-mac.yml" : "alpha-mac.yml"] = macFeed(manifest);
      const entry = builds.channels[channel];
      if (!entry) throw new Error("A moved channel has no builds.");
      for (const chip of ["arm64", "x64"]) {
        const kinds = entry.systems.macos?.[chip];
        if (!kinds)
          throw new Error("A Mac release must carry the universal ZIP for both architectures.");
        kinds.dmg = {
          url: buildDownloadUrl(manifest.version, manifest.dmg.asset, PUBLIC_RELEASE_NAMES),
          sha256: manifest.dmg.sha256,
        };
      }
      // Every channel the release moves names its Windows installer and the
      // zip of the same app, so a stable handed to alpha keeps both
      // (docs/windows.md). The lookup reads this entry by version.
      if (manifest.windows && options.windowsZip) {
        entry.systems.windows = {
          x64: {
            [WINDOWS_INSTALLER]: {
              url: buildDownloadUrl(manifest.version, manifest.windows.asset, PUBLIC_RELEASE_NAMES),
              sha256: manifest.windows.sha256,
            },
            [WINDOWS_ZIP]: {
              url: buildDownloadUrl(
                manifest.version,
                options.windowsZip.asset,
                PUBLIC_RELEASE_NAMES,
              ),
              sha256: options.windowsZip.sha256,
            },
          },
        };
      }
    }
    // The reader every installed copy runs is the last word, before the feed
    // switches: a file it refuses would hide every build, Mac and Linux too.
    if (!parseBuilds(builds, PUBLIC_RELEASE_NAMES))
      throw new Error("The next builds file does not validate.");
    files[PUBLIC_RELEASE_NAMES.targetsFile] = `${JSON.stringify(advanced.targets, null, 2)}\n`;
    files[PUBLIC_RELEASE_NAMES.buildsFile] = `${JSON.stringify(builds, null, 2)}\n`;
    files[`versions/${manifest.version}.json`] = `${JSON.stringify(manifest, null, 2)}\n`;
  }
  return { files, notes: advanced.notes };
}
