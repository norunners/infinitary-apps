import { dirname, join, resolve } from "node:path";
import type { Card } from "@shared/cards";
import type { Said } from "@shared/i18n/said";
import type { SecretsInstall } from "@shared/secrets";
import type { CoreEventSink } from "../events";
import type { HostCapabilities } from "../host";
import { hostEnv } from "../hostEnv";
import { hostPlatform } from "../platform";
import { TaskService } from "../tasks/taskService";
import { readLinuxInstallation } from "../update/linuxInstall";
import type { LinuxPackage } from "../update/releaseBuilds";
import type { SecretAskEnded } from "./asks";
import { type SecretBringEnded, SecretBrings } from "./bring";
import { secretChangeLine } from "./fromAWindow";
import { ProtectedSecrets } from "./protected";
import type { WorkingCopy } from "./recipient";
import type { EndedUseReceipt } from "./requests";
import { SecretsSettings } from "./settings";

/**
 * A task's working copy for Secrets (docs/secrets.md, "A decision that
 * follows the project"): its folder, only when the app made it in its
 * working copies' folder (`createTaskWorktree`), and the repository it is a
 * copy of. A task built in place, or with no repository, has none.
 */
export function workingCopyOf(
  task: { repoId: string | null; worktreeDir: string } | undefined,
  worktreesDir: string,
): WorkingCopy | undefined {
  if (!task?.repoId || !task.worktreeDir) return undefined;
  if (dirname(resolve(task.worktreeDir)) !== resolve(worktreesDir)) return undefined;
  return { root: task.worktreeDir, project: task.repoId };
}

/**
 * A task's working copy on the computer that runs work it is placed on
 * (docs/secrets.md, "A decision that follows the project"): the folder that
 * computer's roster names for it (`PlacedSessions.copyFolder`), and the
 * repository it is a copy of. Only a task of a repository, recorded on that
 * computer, has one.
 */
export function placedCopyOf(
  task: { repoId: string | null; deviceId?: string | null } | undefined,
  computer: string,
  folder: string | undefined,
): WorkingCopy | undefined {
  if (!task?.repoId || task.deviceId !== computer || !folder) return undefined;
  return { root: folder, project: task.repoId };
}

type SecretsSupervisor = {
  cards: {
    get(id: string): Card | undefined;
    values(): Iterable<Card>;
    hostCards: {
      raiseHostCard(card: Omit<Card, "author" | "priority" | "status" | "createdAt">): void;
      withdrawHostCard(id: string, reason: string): void;
    };
  };
  steer: {
    secretsUseStarted(task: string, request: string): void;
    secretsUseEnded(task: string, receipt: EndedUseReceipt, restarted?: boolean): void;
    secretsAskEnded(task: string | null, ended: SecretAskEnded): void;
    secretsBringEnded(task: string, ended: SecretBringEnded): void;
  };
  hostOps: {
    setSecretsDecision(
      decide: (
        offer: string,
        answers?: readonly { name: string; values: readonly string[] }[],
      ) => Promise<void>,
    ): void;
  };
};

/**
 * How this app was installed, as Settings names the way out when the computer
 * cannot confirm the person: on Linux by its package, where one Infinitary
 * cannot name reads as an AppImage, since an installed package names itself.
 */
export function secretsInstall(linux: { package: LinuxPackage | null } | null): SecretsInstall {
  if (!linux) return "other";
  if (linux.package === "nix") return "nix";
  if (linux.package === "deb" || linux.package === "rpm" || linux.package === "arch")
    return "package";
  return "appimage";
}

export function hostSecretsInstall(app: HostCapabilities["app"]): SecretsInstall {
  return secretsInstall(
    hostPlatform() !== "linux"
      ? null
      : app.packaged
        ? readLinuxInstallation({
            chip: process.arch,
            resourcesDir: app.resourcesDir,
            execPath: process.execPath,
            env: process.env,
          })
        : { package: null },
  );
}

/**
 * Secrets and the brings beside it (docs/secrets.md), opened over the data
 * folder where the host offers native Secrets and absent elsewhere. Both
 * owners share one card decision; an ask, a bring or a use that waited
 * through a restart is picked up here.
 */
export function startSecrets(options: {
  host: HostCapabilities["secrets"];
  install?: SecretsInstall;
  userData: string;
  /** Where the app makes each task's working copy, by task id (`createTaskWorktree`). */
  worktreesDir: string;
  /** A task's working copy on a computer that runs work, as that computer's roster names it. */
  placedCopyFolder?: (computer: string, task: string) => string | undefined;
  beforeUse: () => Promise<void>;
  supervisor: SecretsSupervisor;
  tasks: Pick<TaskService, "get" | "onChange" | "listedTasks">;
  emit: CoreEventSink;
  /** This computer's name, which a refusal sent to another window names. */
  homeName?: () => string | undefined;
  approvingMac?: (paired: string) => boolean;
  /** Whether a paired device may still approve secret uses (`ProtectedSecretsOptions.approves`). */
  approves?: (paired: string) => boolean;
  /** Whether a paired device is a computer that controls this first mate and sets up approving devices for it. */
  controller?: (device: string) => boolean;
  /** A paired device's name, for the feed line a change from its window adds. */
  computerName?: (device: string) => string | undefined;
  /** Puts a line in the feed. */
  note?: (line: Said) => void;
}): { secrets: SecretsSettings; secretBrings: SecretBrings } {
  const { host, userData, supervisor, tasks, emit } = options;
  const hostCards = supervisor.cards.hostCards;
  const taskOpen = (task: string) =>
    !TaskService.isClosed(tasks.get(task) ?? { status: "dropped" });
  const taskTitle = (task: string) => tasks.get(task)?.title;
  const changed = () => emit("inf:secrets:changed", {});
  const secrets = new SecretsSettings({
    beforeUse: options.beforeUse,
    ...(host
      ? {
          open: (initialize) =>
            ProtectedSecrets.open({
              dir: join(userData, "secrets"),
              custody: host.custody,
              ...(host.authentication ? { authentication: host.authentication } : {}),
              environment: hostEnv,
              workingCopy: (task) => workingCopyOf(tasks.get(task), options.worktreesDir),
              ...(options.approves ? { approves: options.approves } : {}),
              placedCopy: (task, computer) =>
                placedCopyOf(tasks.get(task), computer, options.placedCopyFolder?.(computer, task)),
              initialize,
            }),
          ...(host.unlock ? { unlock: host.unlock } : {}),
          ...(host.keyringPassword ? { keyringPassword: host.keyringPassword } : {}),
          ...(host.screen ? { screen: host.screen } : {}),
          ...(host.desktop ? { desktop: host.desktop } : {}),
          ...(host.recovery ? { recovery: host.recovery } : {}),
          ...(host.clipboard ? { clipboard: host.clipboard } : {}),
        }
      : {}),
    ...(options.install ? { install: options.install } : {}),
    raise: (card) => hostCards.raiseHostCard(card),
    openCard: (id) => supervisor.cards.get(id),
    withdraw: (id, reason) => hostCards.withdrawHostCard(id, reason),
    started: (task, request) => supervisor.steer.secretsUseStarted(task, request),
    settled: (task, receipt, restarted) =>
      supervisor.steer.secretsUseEnded(task, receipt, restarted),
    ...(host ? { asksFile: join(userData, "secret-asks.json") } : {}),
    asked: (task, ended) => supervisor.steer.secretsAskEnded(task, ended),
    taskOpen,
    taskTitle,
    changed,
    keyBrings: (nonce) => secretBrings.keyBrings(nonce),
    ...(options.approvingMac ? { approvingMac: options.approvingMac } : {}),
    ...(options.controller ? { controller: options.controller } : {}),
    ...(options.computerName ? { computerName: options.computerName } : {}),
    ...(options.homeName ? { homeName: options.homeName } : {}),
    changedElsewhere: (change) =>
      options.note?.(
        secretChangeLine(change, options.computerName?.(change.window) ?? change.window),
      ),
  });
  const secretBrings = new SecretBrings({
    owner: async (initialize) => (await secrets.ready(initialize))?.protected,
    offered: !!host,
    environment: hostEnv,
    raise: (card) => hostCards.raiseHostCard(card),
    withdraw: (id, reason) => hostCards.withdrawHostCard(id, reason),
    changed,
    brought: (task, ended) => supervisor.steer.secretsBringEnded(task, ended),
    taskOpen,
    taskTitle,
    ...(host ? { file: join(userData, "secret-brings.json") } : {}),
  });
  tasks.listedTasks.setReader((card) => secrets.tasksOnCard(card));
  supervisor.hostOps.setSecretsDecision((offer, answers) =>
    secretBrings.owns(offer)
      ? secretBrings.decide(offer)
      : secrets.decide(offer, "card", undefined, answers),
  );
  // A closed task's waiting asks and its allowances end (docs/secrets.md, "Allow for this task").
  const closed = new Set<string>();
  tasks.onChange(({ taskIds }) => {
    for (const task of taskIds) {
      if (taskOpen(task)) closed.delete(task);
      else if (!closed.has(task)) {
        closed.add(task);
        void secrets.taskClosed(task);
      }
    }
  });
  // A use's or a device setup's card an earlier run left up answers nothing now.
  secrets.endEarlierCards(
    [...supervisor.cards.values()].filter((card) => card.author === "host").map((card) => card.id),
  );
  void secrets.resumeAsks(); // An ask that waited through a restart comes back with a new pass.
  void secrets.resumeUses(); // A use a restart ended is told to its requester now.
  secretBrings.resume(); // A bring that waited through a restart ends, and its asker hears so.
  return { secrets, secretBrings };
}
