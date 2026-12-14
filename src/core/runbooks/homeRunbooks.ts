import { join } from "node:path";
import type { KnownForgeHost } from "@shared/forge";
import { desktopConventions } from "@shared/platform";
import { BATCHED_PULL_REQUESTS_OFFER, FSEVENTSD_WATCH_OFFER } from "@shared/runbooks";
import type { HostCapabilities } from "../host";
import type { AppPaths } from "../paths";
import { PluginRecords } from "../plugins/pluginRecords";
import type { ManagedPolicyOwner } from "../policy/managedPolicy";
import type { StartTimings } from "../startTimings";
import type { AppDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import { RepoRegistry } from "../workspace/repoRegistry";
import { readProjectSshHosts, readSshHostNames } from "../workspace/sshHostName";
import { Runbooks } from "./runbooks";

/**
 * The home's settings, plugin records, runbooks and project registry
 * (docs/runbooks.md, docs/forge.md), wired in boot order so SSH host aliases
 * and active batch offers are ready before forges stamp the projects.
 */
export async function startHomeRunbooks({
  db,
  host,
  paths,
  runbookSource,
  policy,
  knownHosts,
  startTimings,
}: {
  db: AppDatabase;
  host: Pick<HostCapabilities, "app">;
  paths: Pick<AppPaths, "pluginsDir" | "personalWorkspaceDir" | "fleetDir" | "userData">;
  runbookSource: string;
  policy: Pick<ManagedPolicyOwner, "current" | "subscribe">;
  knownHosts: () => KnownForgeHost[];
  startTimings: Pick<StartTimings, "mark">;
}) {
  const settings = new SettingsStore(db, desktopConventions(host.app.platform).dictationKey);
  const pluginRecords = new PluginRecords(db);
  const runbooks = new Runbooks(
    join(runbookSource, "resources/runbooks"),
    settings,
    () =>
      pluginRecords
        .installed()
        .filter((record) => record.kind === "runbook")
        .map((record) => join(paths.pluginsDir, record.id)),
    join(paths.personalWorkspaceDir, "runbooks"),
    // Batched pull requests stay offered while a project still uses them (docs/runbooks.md, "Built-ins").
    (offer) =>
      offer === BATCHED_PULL_REQUESTS_OFFER
        ? repos
            .list()
            .filter((repo) => repo.kind !== "personal" && repo.delivery === "queue-pr")
            .map((repo) => repo.name)
        : [],
    () => !policy.current().effective.disablePersonalResources,
    () => policy.current().effective.runbooks,
  );
  policy.subscribe(() => runbooks.policyChanged());
  startTimings.mark("settings-runbooks");
  const repos = new RepoRegistry(db, paths.fleetDir, {
    settings,
    appDataDir: paths.userData,
    knownHosts,
    readSshHosts: readSshHostNames,
    batchesOffered: () => runbooks.offers().has(BATCHED_PULL_REQUESTS_OFFER),
  });
  // Before the forges below stamp the projects already here.
  await readProjectSshHosts(repos.list());
  // Before the runbook is kept on below: that start reads the project list,
  // and the registry would keep the answer it read before the runbook went on.
  runbooks.subscribe(() => repos.runbooksChanged());
  // Every resource refresh asks this; offers() answers from the runbooks' kept scan.
  let fseventsdWatched = runbooks.offers().has(FSEVENTSD_WATCH_OFFER);
  runbooks.subscribe(() => {
    fseventsdWatched = runbooks.offers().has(FSEVENTSD_WATCH_OFFER);
  });
  // Someone already batching keeps the runbook on after the update that started it off.
  runbooks.keepOffersInUse();
  startTimings.mark("projects");
  return {
    settings,
    pluginRecords,
    runbooks,
    repos,
    fseventsdWatched: () => fseventsdWatched,
  };
}
