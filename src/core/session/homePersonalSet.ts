import { homedir } from "node:os";
import { type EnabledClaudePlugins, readEnabledClaudePlugins } from "../claude/claudePlugins";
import {
  extraWithinBudget,
  type PersonalDigests,
  type PersonalFile,
  type PersonalVersion,
  personalFingerprint,
  personalSetFiles,
  personalSetVersion,
} from "./personalSet";

/**
 * The home's personal instructions and skills as one versioned set
 * (docs/personal-resources.md, "One set, kept on each computer"): listed
 * again from this user's home folder whenever it is asked, so an edit counts
 * from the next time anything asks, and read only where a file changed since
 * it last looked. A new fingerprint is a new version, since the moment it
 * was first seen, kept in Settings so a restart keeps it. Which Claude Code
 * plugins are on is read again with every version, before it is taken, so no
 * version is ever taken without that setting.
 */
export class HomePersonalSet {
  private readonly listeners = new Set<() => void>();
  /** Each file's fingerprint by what its listing saw, so an unchanged file is not read again. */
  private readonly digests: PersonalDigests = new Map();
  /** The skills and hook copies last left out for their size, named in the log once each time they change. */
  private left = "";
  /** The plugin setting as last read, kept when a later read fails. */
  private pluginSetting: EnabledClaudePlugins | undefined;

  constructor(
    private readonly options: {
      enabled: () => boolean;
      saved: {
        get: () => { version: string; since: number } | undefined;
        set: (seen: { version: string; since: number }) => void;
      };
      now: () => number;
      home?: string;
      /** Reads which Claude Code plugins are on (`claudePlugins.ts`); none without it. */
      plugins?: () => Promise<EnabledClaudePlugins | undefined>;
      /**
       * The approved copies of the person's hooks (docs/hooks.md, "On
       * another computer"), which the set carries while Hooks is on, with
       * or without the personal instructions and skills.
       */
      hooks?: { enabled: () => boolean; files: () => PersonalFile[] };
      log?: (line: string) => void;
    },
  ) {}

  /** The set is sent: the personal resources or Hooks is on. */
  enabled(): boolean {
    return this.options.enabled() || this.options.hooks?.enabled() === true;
  }

  private hookFiles(hooks: boolean): PersonalFile[] {
    return hooks && this.options.hooks?.enabled() ? this.options.hooks.files() : [];
  }

  /** The set's version from what it holds: the person's own files only while their switch is on. */
  private versionOf(
    enabled: EnabledClaudePlugins | undefined,
    extra: readonly PersonalFile[],
  ): { version: string; files: number; left: string[] } {
    if (this.options.enabled())
      return personalSetVersion(this.home(), this.digests, enabled, extra);
    const fit = extraWithinBudget(extra);
    return { version: personalFingerprint(fit.files), files: fit.files.length, left: fit.left };
  }

  private filesOf(
    enabled: EnabledClaudePlugins | undefined,
    extra: readonly PersonalFile[],
  ): { files: PersonalFile[]; left: string[] } {
    if (this.options.enabled()) return personalSetFiles(this.home(), enabled, extra);
    const fit = extraWithinBudget(extra);
    return { files: fit.files, left: fit.left };
  }

  /**
   * The version now; a fingerprint not seen before is a new version, which
   * listeners hear. Without `plugins`, the version of the set as a computer
   * that keeps no plugins is sent it, and without `hooks` as one that keeps
   * no hook copies (`personal-hooks`), since when the home has had its set.
   */
  async current(plugins = true, hooks = true): Promise<{ version: PersonalVersion }> {
    const enabled = await this.plugins();
    const { version, files, left } = this.versionOf(enabled, this.hookFiles(true));
    const seen = this.seen(version, files, left);
    if (plugins && hooks) return { version: seen };
    const part = this.versionOf(plugins ? enabled : undefined, this.hookFiles(hooks));
    return { version: { ...seen, version: part.version, files: part.files } };
  }

  /** The set now, read whole, with the version its bytes make: what is sent. */
  async read(
    plugins = true,
    hooks = true,
  ): Promise<{ version: PersonalVersion; files: PersonalFile[] }> {
    if (!plugins || !hooks) {
      const { since } = (await this.current()).version;
      const { files } = this.filesOf(
        plugins ? await this.plugins() : undefined,
        this.hookFiles(hooks),
      );
      return {
        version: { version: personalFingerprint(files), since, files: files.length },
        files,
      };
    }
    const { files, left } = this.filesOf(await this.plugins(), this.hookFiles(true));
    return { version: this.seen(personalFingerprint(files), files.length, left), files };
  }

  /** A new version was read; the computers are sent it. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private async plugins(): Promise<EnabledClaudePlugins | undefined> {
    this.pluginSetting = (await this.options.plugins?.()) ?? this.pluginSetting;
    return this.pluginSetting;
  }

  private home(): string {
    return this.options.home ?? homedir();
  }

  private seen(version: string, files: number, left: string[]): PersonalVersion {
    const saved = this.options.saved.get();
    const changed = saved?.version !== version;
    const since = !changed && saved ? saved.since : this.options.now();
    if (changed) this.options.saved.set({ version, since });
    const named = left.join(", ");
    if (named !== this.left && named.length > 0)
      this.options.log?.(
        `personal skills or hook copies too large to send to other computers: ${named}`,
      );
    this.left = named;
    if (changed) for (const listener of [...this.listeners]) listener();
    return { version, since, files };
  }
}

export function homePersonalSetOver(
  settings: {
    getPersonalResourcesEnabled(): boolean;
    getPersonalVersion(): { version: string; since: number } | undefined;
    setPersonalVersion(seen: { version: string; since: number }): void;
  },
  options: {
    now: () => number;
    home?: string;
    plugins?: () => Promise<EnabledClaudePlugins | undefined>;
    hooks?: { enabled: () => boolean; files: () => PersonalFile[] };
    log?: (line: string) => void;
  },
): HomePersonalSet {
  return new HomePersonalSet({
    plugins: () => readEnabledClaudePlugins(),
    enabled: () => settings.getPersonalResourcesEnabled(),
    saved: {
      get: () => settings.getPersonalVersion(),
      set: (seen) => settings.setPersonalVersion(seen),
    },
    log: (line) => console.warn(`[personal] ${line}`),
    ...options,
  });
}
