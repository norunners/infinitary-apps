import { statSync } from "node:fs";
import { join } from "node:path";
import { readLocalYes } from "@core/policy/localYes";
import { askDoor } from "@core/policy/localYesDoor";
import {
  LOCAL_YES_FILE,
  type LocalYesAnswer,
  type LocalYesDoorRequest,
  type LocalYesState,
  type LocalYesWorkState,
} from "@shared/localYes";

/** How often the window looks at the run's file, as it looks at its other words (`TAKE_OVER_LOOK_MS`). */
const LOOK_MS = 1_000;

/**
 * The yes of the work this computer runs for another first mate, as its
 * window reads and answers it (docs/managed-policy.md, "A yes on this
 * computer"). The work runs in a program of its own, which alone writes
 * `local-yes.json` in its folder: the window reads that file again as it
 * changes, and answers through the run's door, which refuses the crew's
 * programs and takes this window's program, which the run did not start.
 */
export class WorkLocalYes {
  private timer: ReturnType<typeof setInterval> | null = null;
  private seen = "";
  private failed = false;

  constructor(
    private readonly options: {
      workDir: string | undefined;
      broadcast: (state: LocalYesWorkState) => void;
      lookMs?: number;
    },
  ) {}

  start(): void {
    if (this.timer || !this.options.workDir) return;
    this.seen = this.stamp();
    this.timer = setInterval(() => {
      const now = this.stamp();
      if (now === this.seen) return;
      this.seen = now;
      this.options.broadcast(this.get());
    }, this.options.lookMs ?? LOOK_MS);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  get(): LocalYesWorkState {
    return { state: this.read(), failed: this.failed };
  }

  answer(ask: string, answer: LocalYesAnswer): Promise<LocalYesWorkState> {
    return this.ask({ verb: "answer", ask, answer });
  }

  end(device?: string): Promise<LocalYesWorkState> {
    return this.ask({ verb: "end", ...(device ? { device } : {}) });
  }

  private async ask(request: LocalYesDoorRequest): Promise<LocalYesWorkState> {
    const { workDir } = this.options;
    const answered = workDir ? await askDoor(workDir, request) : null;
    this.failed = !answered?.ok;
    const state: LocalYesWorkState = {
      state: answered?.ok ? answered.state : this.read(),
      failed: this.failed,
    };
    this.options.broadcast(state);
    return state;
  }

  private read(): LocalYesState | null {
    const { workDir } = this.options;
    return workDir ? readLocalYes(workDir) : null;
  }

  private stamp(): string {
    const { workDir } = this.options;
    if (!workDir) return "";
    try {
      const stat = statSync(join(workDir, LOCAL_YES_FILE));
      return `${stat.mtimeMs}:${stat.size}`;
    } catch {
      return "";
    }
  }
}
