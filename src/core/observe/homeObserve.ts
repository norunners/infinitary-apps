import type { EventSeam } from "../eventSeam";
import type { HostCapabilities } from "../host";
import type { CrewSupervisor } from "../orchestrator/crewSupervisor";
import type { FirstmateAgent } from "../orchestrator/firstmateAgent";
import type { AppDatabase } from "../storage/db";
import type { SettingsStore } from "../storage/settingsStore";
import type { TaskService } from "../tasks/taskService";
import type { RepoRegistry } from "../workspace/repoRegistry";
import { isObserveEnabled } from "./gate";
import { ObserveService } from "./observeService";

/**
 * Transcripts and decision observation in development builds, attached to the
 * core event seam.
 */
export function startHomeObserve({
  host,
  db,
  tasks,
  settings,
  repos,
  firstmate,
  crewmateTranscript,
  supervisor,
  eventSeam,
}: {
  host: Pick<HostCapabilities, "app">;
  db: AppDatabase;
  tasks: TaskService;
  settings: SettingsStore;
  repos: RepoRegistry;
  firstmate: Pick<FirstmateAgent, "isBusy" | "modelRef" | "sessionFile">;
  crewmateTranscript: NonNullable<
    ConstructorParameters<typeof ObserveService>[0]["crewmateTranscript"]
  >;
  supervisor: Pick<CrewSupervisor, "cards">;
  eventSeam: Pick<EventSeam, "attachObserve">;
}): ObserveService {
  const observe = new ObserveService({
    enabled: isObserveEnabled({
      packaged: host.app.packaged,
      version: host.app.version,
      env: process.env,
    }),
    db,
    tasks,
    settings,
    repos,
    liveStatus: () => ({
      firstmateBusy: firstmate.isBusy(),
      firstmateModel: firstmate.modelRef(),
      firstmateSessionFile: firstmate.sessionFile(),
    }),
    crewmateTranscript,
    cardThreads: (sessionId) => supervisor.cards.observeThreads(sessionId),
  });
  eventSeam.attachObserve((event) => observe.onEvent(event));
  return observe;
}
