import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { hostEnv } from "../../src/core/hostEnv";
import { IntegrationSettingsStore, IntegrationsService } from "../../src/core/integrations/index";
import { mcpIntegration } from "../../src/core/integrations/providers/mcp/mcpIntegration";
import type { IntegrationKeys } from "../../src/core/integrations/secrets";
import { openInMemoryDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { atUtilityQos } from "../../src/core/utilityQos";
import {
  type NotesBook,
  type NotesHttpServer,
  publishNotes,
  SAMPLE_NOTES,
  type StandInEra,
  serveNotesHttp,
} from "./mcpStandIn";

/**
 * What the MCP binding's tests share (src/core/integrations/providers/mcp/,
 * mcpIntegration.test.ts and its mcpIntegration.*.test.ts siblings): each
 * test pushes what it opened onto `opened`, and its file's
 * `afterEach(closeOpened)` disposes of it, so a failed test leaves no
 * service, server or database open for the next.
 */

export const STAND_IN = resolve(__dirname, "mcpStandIn.ts");
export const task = { kind: "task", taskId: "task-1" } as const;

export const opened: { service: IntegrationsService; http?: NotesHttpServer; close: () => void }[] =
  [];

export async function closeOpened(): Promise<void> {
  for (const { service, http, close } of opened.splice(0)) {
    await service.dispose();
    await http?.close();
    close();
  }
}

/**
 * A service over a fresh folder with the MCP binding alone, as the
 * composition root wires it, and a task whose asks it keeps; with `keys`,
 * the binding keeps a server's keys there.
 */
export function serviceIn(
  root: string,
  keys?: IntegrationKeys,
  signIn?: Pick<Parameters<typeof mcpIntegration>[0], "open" | "now" | "probeWaitMs">,
  reads?: Pick<
    ConstructorParameters<typeof IntegrationsService>[0],
    "reads" | "panelReads" | "push"
  >,
): {
  service: IntegrationsService;
  tasks: TaskService;
  binding: ReturnType<typeof mcpIntegration>;
  close: () => void;
} {
  const db = openInMemoryDatabase();
  const tasks = new TaskService({ db, strict: true });
  seedTask(tasks, { id: task.taskId, title: "Keep the week's notes", status: "idle" });
  let service: IntegrationsService | undefined;
  const binding = mcpIntegration({
    root,
    env: () => hostEnv(),
    belowUi: (file, args) => atUtilityQos(file, args),
    cwd: () => root,
    version: "0.0.0-test",
    changed: () => service?.changed(),
    ...(keys ? { keys } : {}),
    ...signIn,
  });
  service = new IntegrationsService({
    bindings: [binding],
    store: new IntegrationSettingsStore(root),
    asks: {
      keep: (taskId, ask) => tasks.delivery.keepWriteAsk(taskId, ask),
      take: (taskId, askId) => tasks.delivery.takeWriteAsk(taskId, askId),
      record: (taskId, askId, outcome) =>
        tasks.delivery.recordWriteAskOutcome(taskId, askId, outcome),
    },
    ...reads,
  });
  return { service, tasks, binding, close: () => db.close() };
}

type Served = {
  runs: string;
  /** Change the notes the way the person would elsewhere. */
  addNote: (text: string) => void;
  notes: () => string[];
  http?: NotesHttpServer;
};

export async function serve(
  era: StandInEra,
  transport: "stdio" | "http",
  root: string,
): Promise<Served> {
  if (transport === "http") {
    const http = await serveNotesHttp(era);
    return {
      runs: http.url,
      addNote: (text) => http.addNote(text),
      notes: () => http.book.notes,
      http,
    };
  }
  const file = join(root, "notes.json");
  const notes = (): string[] => (JSON.parse(readFileSync(file, "utf8")) as NotesBook).notes;
  writeFileSync(file, JSON.stringify({ notes: SAMPLE_NOTES }));
  return {
    // The program and its paths as a person writes them, quoted where a folder has a space.
    runs: `'${process.execPath}' '${STAND_IN}' stdio ${era} '${file}'`,
    // Whole, in one rename: the child polls this file while it runs (INF-2782).
    addNote: (text) => publishNotes(file, { notes: [...notes(), text] }),
    notes,
  };
}
