import { LaunchMarks } from "@core/startTimings";

/**
 * This window process's launch marks (`LaunchMarks`): one per process, so the
 * window, its first frame and the first mate's welcome each mark where they
 * happen. A run with no window marks none.
 */
export const launchMarks = new LaunchMarks();
