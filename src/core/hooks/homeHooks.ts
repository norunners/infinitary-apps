import { randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  type ApprovedHook,
  type FoundHook,
  HOOK_SET_ROOT,
  type HookFileText,
  type HookRow,
  type HookRun,
  type HooksChange,
  type HooksView,
  type SavedHooks,
} from "@shared/hooks";
import * as m from "@shared/i18n/messages.generated";
import {
  type EffectivePolicy,
  type ManagedPolicy,
  NO_POLICY,
  PolicyLocked,
  setBy,
  UNMANAGED,
} from "@shared/managedPolicy";
import type { ResolveClaudeSettings } from "../claude/claudeAccess";
import { keptCopyPath } from "./hookCommand";
import { type FoundHookFiles, findHooks, type HookProject } from "./hookSources";
import { organizationRows, organizationRuns } from "./organizationHooks";

/**
 * The one writer of the person's hooks on the home (docs/hooks.md): the
 * Hooks switch, the copy of each hook the person turned on, and the hooks
 * written in Settings. Turning a hook on keeps a copy of its command and of
 * each file it names, under `files/<sha256>/<name>`; only those copies run,
 * so a source changed since shows as Changed and the approved copy keeps
 * running until the person turns the new one on. The administrator's
 * hooks come from the managed policy, never from here, and
 * `allowManagedHooksOnly` leaves the person's off and unchangeable.
 */

/** A refusal the Settings row shows as it stands; its words are the reason. */
export class HooksRefused extends Error {}

export type HomeHooksOptions = {
  saved: { get: () => SavedHooks; set: (hooks: SavedHooks) => void };
  /** The folder that keeps approved copies, `userData/hooks/files`. */
  copies: string;
  home: string;
  projects: () => readonly HookProject[];
  now: () => number;
  resolve?: ResolveClaudeSettings;
  /** The home's own administrator policy, which Settings on the home lists. */
  policy?: () => ManagedPolicy;
};

/** How the crewmate's words and the record name a hook: where it came from, and its command. */
function hookName(hook: Pick<FoundHook, "source" | "project" | "command">): string {
  // i18n-exempt: served to the crewmate model and the first mate with the gate's line.
  const from =
    hook.source === "user"
      ? "Claude Code user settings"
      : hook.source === "settings"
        ? "Settings"
        : `${hook.project?.name ?? "project"} ${hook.source === "project-local" ? ".claude/settings.local.json" : ".claude/settings.json"}`;
  const command = hook.command.length > 400 ? `${hook.command.slice(0, 399)}…` : hook.command;
  return `${from}: ${command}`;
}

export function hookRunOf(hook: ApprovedHook): HookRun {
  return {
    id: hook.id,
    name: hookName(hook),
    event: hook.event,
    matcher: hook.matcher,
    timeout: hook.timeout,
    parts: hook.parts,
    files: hook.files.map((file) => ({
      sha256: file.sha256,
      name: basename(file.path),
      exec: file.exec,
    })),
  };
}

export class HomeHooks {
  private readonly listeners = new Set<() => void>();

  constructor(private readonly options: HomeHooksOptions) {}

  enabled(): boolean {
    return this.options.saved.get().enabled;
  }

  /** The folder of approved copies on the home. */
  copies(): string {
    return this.options.copies;
  }

  /**
   * The hooks a task of this project runs now under its effective policy:
   * the organization's first, whether or not Hooks is on, then the
   * approved hooks while Hooks is on and the policy leaves them.
   */
  runsFor(projectId: string | null, policy: EffectivePolicy = NO_POLICY): HookRun[] {
    const organization = organizationRuns(policy.hooks);
    const saved = this.options.saved.get();
    if (!saved.enabled || policy.allowManagedHooksOnly) return organization;
    return [
      ...organization,
      ...saved.approved
        .filter((hook) => !hook.project || hook.project.id === projectId)
        .map(hookRunOf),
    ];
  }

  private policy(): ManagedPolicy {
    return this.options.policy?.() ?? UNMANAGED;
  }

  /**
   * Every approved copy, as the set a computer that runs work keeps holds
   * it: none while Hooks is off. A copy missing here is left out, and a
   * call its hook covers stops there.
   */
  setFiles(): { path: string; data: Buffer; exec: boolean }[] {
    const saved = this.options.saved.get();
    if (!saved.enabled || this.policy().effective.allowManagedHooksOnly) return [];
    const seen = new Set<string>();
    const files: { path: string; data: Buffer; exec: boolean }[] = [];
    for (const run of saved.approved.map(hookRunOf))
      for (const file of run.files) {
        const path = `${HOOK_SET_ROOT}/${file.sha256}/${file.name}`;
        if (seen.has(path)) continue;
        seen.add(path);
        try {
          files.push({
            path,
            data: readFileSync(keptCopyPath(this.options.copies, file)),
            exec: file.exec,
          });
        } catch {}
      }
    return files;
  }

  /** The switch or the approved list changed: computers are sent the copies. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private async found(): Promise<FoundHookFiles[]> {
    return findHooks({
      home: this.options.home,
      projects: this.options.projects(),
      written: this.options.saved.get().written,
      ...(this.options.resolve ? { resolve: this.options.resolve } : {}),
    });
  }

  async view(): Promise<HooksView> {
    return this.viewOf(await this.found());
  }

  private viewOf(found: readonly FoundHookFiles[]): HooksView {
    const saved = this.options.saved.get();
    const approved = new Map(saved.approved.map((hook) => [hook.id, hook]));
    const rows: HookRow[] = found.map(({ data: _data, ...hook }) => {
      const kept = approved.get(hook.id);
      if (!kept) return { hook, state: "off" };
      return kept.fingerprint === hook.fingerprint && !hook.notRun
        ? { hook, state: "on" }
        : { hook, state: "changed", approved: kept };
    });
    const ids = new Set(found.map((hook) => hook.id));
    for (const kept of saved.approved)
      if (!ids.has(kept.id)) {
        const { approvedAt: _at, ...hook } = kept;
        rows.push({ hook, state: "removed", approved: kept });
      }
    const policy = this.policy();
    return {
      enabled: saved.enabled,
      rows,
      written: saved.written,
      organization: organizationRows(policy),
      ...(policy.effective.allowManagedHooksOnly
        ? {
            managedOnly: setBy(policy, "allowManagedHooksOnly").map(({ kind, location }) => ({
              kind,
              location,
            })),
          }
        : {}),
    };
  }

  /**
   * A file a listed hook names, for the person to read: the source's bytes
   * while they still have that fingerprint, else the kept copy's.
   */
  async file(id: string, sha256: string): Promise<HookFileText> {
    const found = (await this.found()).find((hook) => hook.id === id);
    const index = found?.files.findIndex((file) => file.sha256 === sha256) ?? -1;
    let data = index >= 0 ? found?.data[index] : undefined;
    if (!data) {
      const kept = this.options.saved
        .get()
        .approved.find((hook) => hook.id === id)
        ?.files.find((file) => file.sha256 === sha256);
      try {
        data = kept
          ? readFileSync(keptCopyPath(this.options.copies, { sha256, name: basename(kept.path) }))
          : undefined;
      } catch {}
    }
    if (!data) return null;
    // A NUL byte marks a file that is not text, as git and most editors read it.
    return data.includes(0)
      ? { text: "", binary: true }
      : { text: data.toString("utf8"), binary: false };
  }

  /** Changes run one at a time, so each reads the list the one before it saved. */
  private changing: Promise<unknown> = Promise.resolve();

  /** The person's change, answered with the list as it stands after. */
  change(change: HooksChange): Promise<HooksView> {
    const run = this.changing.then(() => this.apply(change));
    this.changing = run.catch(() => {});
    return run;
  }

  private async apply(change: HooksChange): Promise<HooksView> {
    if (this.policy().effective.allowManagedHooksOnly)
      throw new PolicyLocked("allowManagedHooksOnly");
    const saved = this.options.saved.get();
    switch (change.kind) {
      case "enabled":
        this.save({ ...saved, enabled: change.enabled });
        break;
      case "off":
        this.save({ ...saved, approved: saved.approved.filter((hook) => hook.id !== change.id) });
        this.prune();
        break;
      case "on": {
        if (!saved.enabled) throw new HooksRefused(m.settingsHooksRefusedOff());
        const hook = (await this.found()).find((each) => each.id === change.id);
        if (!hook) throw new HooksRefused(m.settingsHooksRefusedGone());
        if (hook.notRun) throw new HooksRefused(m.settingsHooksRefusedCannotRun());
        // The person turns on what they saw: a source changed since asks them to look again.
        if (hook.fingerprint !== change.fingerprint)
          throw new HooksRefused(m.settingsHooksRefusedChanged());
        this.keep(hook);
        const { data: _data, notRun: _notRun, ...shown } = hook;
        const approved: ApprovedHook = {
          ...shown,
          event: hook.event as ApprovedHook["event"],
          approvedAt: this.options.now(),
        };
        this.save({
          ...this.options.saved.get(),
          approved: [...saved.approved.filter((each) => each.id !== hook.id), approved],
        });
        this.prune();
        break;
      }
      case "write":
        this.save({ ...saved, written: [...saved.written, { ...change.hook, id: randomUUID() }] });
        break;
      case "unwrite":
        this.save({
          ...saved,
          written: saved.written.filter((hook) => hook.id !== change.id),
          approved: saved.approved.filter((hook) => hook.id !== `settings-${change.id}`),
        });
        this.prune();
        break;
    }
    return this.view();
  }

  private save(hooks: SavedHooks): void {
    this.options.saved.set(hooks);
    for (const listener of [...this.listeners]) listener();
  }

  /** Keeps a copy of each file the hook names, as read when the person saw it. */
  private keep(hook: FoundHookFiles): void {
    hook.files.forEach((file, index) => {
      const data = hook.data[index];
      if (!data) throw new HooksRefused(m.settingsHooksRefusedUnreadable());
      const path = keptCopyPath(this.options.copies, {
        sha256: file.sha256,
        name: basename(file.path),
      });
      if (existsSync(path)) return;
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      const incoming = `${path}.${randomUUID()}`;
      writeFileSync(incoming, data, { mode: file.exec ? 0o700 : 0o600, flag: "wx" });
      chmodSync(incoming, file.exec ? 0o700 : 0o600);
      renameSync(incoming, path);
    });
  }

  /** Copies no approved hook names any more. */
  private prune(): void {
    const names = new Set(
      this.options.saved.get().approved.flatMap((hook) => hook.files.map((file) => file.sha256)),
    );
    let folders: string[];
    try {
      folders = readdirSync(this.options.copies);
    } catch {
      return;
    }
    for (const folder of folders)
      if (!names.has(folder))
        rmSync(join(this.options.copies, folder), { recursive: true, force: true });
  }
}
