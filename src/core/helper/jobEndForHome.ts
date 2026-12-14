import { hearsClientJobEnds } from "@shared/contractFeatures";
import type { InvokeRequest } from "@shared/ipc";
import { contractChange, listsChange } from "../connection/contractChanges";
import type { JobExit } from "../jobs/jobManager";

/** A job's end its crewmate's stop by id caused (`job-stopped-by-owner.md`). */
const JOB_STOPPED_BY_OWNER = contractChange("job-stopped-by-owner");

/**
 * A job's end as the home hears it (`inf:work:job-exit`), in the words its
 * contract reads: a home known to be older hears a Claude client's end
 * without why (`CLIENT_JOB_ENDS_SINCE`), as an exit by signal, and a home
 * without `job-stopped-by-owner` the crewmate's own stop as a plain exit.
 */
export function jobEndForHome(
  end: JobExit,
  homeVersion: string | null,
  homeChanges: readonly string[] | null | undefined,
): InvokeRequest<"inf:work:job-exit">[0]["exit"] {
  const { interrupted, stopped, ownerId: _owner, ...exit } = end;
  const older =
    interrupted === "client" && homeVersion !== null && !hearsClientJobEnds(homeVersion);
  const hearsStop = stopped !== undefined && listsChange(homeChanges, JOB_STOPPED_BY_OWNER);
  return {
    ...exit,
    ...(interrupted && !older ? { interrupted } : {}),
    ...(hearsStop ? { stopped } : {}),
  };
}
