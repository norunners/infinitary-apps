import {
  type WorkspacePaths,
  WorkspaceService,
  type WorkspaceServiceOptions,
} from "./workspaceService";

/** The settings every computer's copy keeper states, so none is left at a default by omission. */
type Stated = "knownHosts" | "pool" | "fetchTimeoutMs";

export type CopyKeeperOptions = Omit<WorkspaceServiceOptions, Stated> &
  Required<Pick<WorkspaceServiceOptions, Stated>>;

/** Home and work computers must state the same Git settings explicitly (docs/helper.md, "Its working copies"). */
export function copyKeeper(paths: WorkspacePaths, options: CopyKeeperOptions): WorkspaceService {
  return new WorkspaceService(paths, options);
}
