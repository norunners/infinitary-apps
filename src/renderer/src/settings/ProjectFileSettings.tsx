import { shortCommit } from "@shared/buildIdentity";
import * as m from "@shared/i18n/messages.generated";
import {
  PROJECT_SETTINGS_PATH,
  type ProjectFileSettingKey,
  type ProjectFileSettings,
  projectSettingChanges,
} from "@shared/projectFiles";
import type { RepoView } from "@shared/repos";
import { rigorSchema } from "@shared/rigor";
import { RIGOR_LABELS } from "@shared/vocabulary";
import type React from "react";
import { useState } from "react";
import { Button } from "../design";
import { messageOf } from "./automationParts";
import { fileSettingWords, PROJECT_POLICY_WORDS } from "./projectsWords";
import { ROW_GAP, SettingError } from "./settingRows";

/**
 * A repository's settings from its own `.infinitary/settings.json`
 * (docs/project-files.md, "In Settings"): a value the file sets reads as
 * from the file, with its commit, and changes only in the file; a change to
 * the file the captain did not merge waits beside Before, After and Apply.
 */

/** Whether the repository's applied file sets `key`. */
export function fromFile(repo: RepoView, key: ProjectFileSettingKey): boolean {
  return repo.fileSettings?.settings[key] !== undefined;
}

/** The line under a setting the file sets: which file and commit, and where to change it. */
export function FileSettingLine({ repo, setting }: { repo: RepoView; setting: string }) {
  const commit = repo.fileSettings?.commit;
  if (!commit) return null;
  return (
    <span data-file-setting={setting} style={{ display: "block", color: "var(--fg-2)" }}>
      {fileSettingWords(commit)}
    </span>
  );
}

/** A value a file setting shows in place of its control. */
export function FileSettingValue({ children }: { children: React.ReactNode }) {
  return (
    <span
      data-file-setting-value=""
      style={{ fontSize: "var(--text-sm)", color: "var(--fg-1)", overflowWrap: "anywhere" }}
    >
      {children}
    </span>
  );
}

function settingName(key: ProjectFileSettingKey): string {
  if (key === "scope") return m.settingsProjectsScope();
  if (key === "rigor") return PROJECT_POLICY_WORDS.rigorTitle;
  if (key === "workingBranch") return m.settingsProjectsWorkingBranch();
  return PROJECT_POLICY_WORDS.checksTitle;
}

/** One setting's value as Settings writes it. */
function valueWords(key: ProjectFileSettingKey, value: string | boolean | null): string {
  if (key === "requireChecks")
    return value ? m.projectFilesSettingOn() : m.projectFilesSettingOff();
  if (key === "rigor") {
    const rigor = rigorSchema.safeParse(value ?? "standard");
    return rigor.success ? RIGOR_LABELS[rigor.data] : String(value);
  }
  // No working branch is the host's default branch, as the field's own empty value says.
  if (key === "workingBranch" && !value) return m.settingsProjectsWorkingBranchEmpty();
  return typeof value === "string" && value ? value : m.projectFilesSettingEmpty();
}

/** What a setting reads as under `settings`, or the app's own saved value it keeps, marked as such. */
function Shown({
  setting,
  settings,
  saved,
}: {
  setting: ProjectFileSettingKey;
  settings: ProjectFileSettings;
  saved: NonNullable<RepoView["fileSettings"]>["saved"];
}) {
  const value = settings[setting];
  if (value !== undefined) return <>{valueWords(setting, value)}</>;
  return (
    <>
      {valueWords(setting, saved[setting] ?? null)}
      <span style={{ display: "block", color: "var(--fg-3)" }}>
        {m.projectFilesSettingAppValue()}
      </span>
    </>
  );
}

/**
 * A change to the repository's `settings.json` the captain did not merge:
 * each setting it changes, as it stands and as the change has it, and
 * Apply, which takes it at the commit shown
 * (`inf:repos:apply-file-settings`); a change that moved since is refused,
 * so Apply never takes a value this view did not show.
 */
export function FileSettingsWaiting({ repo }: { repo: RepoView }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const file = repo.fileSettings;
  const pending = file?.pending;
  if (!file || !pending) return null;
  const changes = projectSettingChanges(file.settings, pending.settings);
  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      // The applied repository reaches Settings as its repo_configured event.
      await window.infinitary.repos.applyFileSettings(repo.id, pending.commit);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      data-file-settings-pending={repo.id}
      aria-label={m.projectFilesSettingsWaitingLabel()}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-2)",
        padding: "var(--space-2) var(--space-3)",
        marginBottom: ROW_GAP,
        borderRadius: "var(--radius-s)",
        background: "var(--warn-dim)",
        fontSize: "var(--text-sm)",
        color: "var(--fg-2)",
      }}
    >
      <span style={{ color: "var(--fg-1)" }}>
        {m.projectFilesSettingsPending({
          path: PROJECT_SETTINGS_PATH,
          commit: shortCommit(pending.commit),
        })}
      </span>
      {changes.length > 0 && (
        <table style={{ borderCollapse: "collapse", width: "100%" }}>
          <thead>
            <tr>
              <th scope="col" style={HEAD} />
              <th scope="col" style={HEAD}>
                {m.projectFilesBefore()}
              </th>
              <th scope="col" style={HEAD}>
                {m.projectFilesAfter()}
              </th>
            </tr>
          </thead>
          <tbody>
            {changes.map((change) => (
              <tr key={change.key} data-file-settings-change={change.key}>
                <th scope="row" style={{ ...CELL, fontWeight: 500, color: "var(--fg-1)" }}>
                  {settingName(change.key)}
                </th>
                <td style={CELL}>
                  <Shown setting={change.key} settings={file.settings} saved={file.saved} />
                </td>
                <td style={{ ...CELL, color: "var(--fg-1)" }}>
                  <Shown setting={change.key} settings={pending.settings} saved={file.saved} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <SettingError error={error} />
      <div>
        <Button
          type="button"
          variant="primary"
          disabled={busy}
          onClick={() => void apply()}
          data-file-settings-apply=""
        >
          {m.projectFilesApply()}
        </Button>
      </div>
    </section>
  );
}

const HEAD: React.CSSProperties = {
  textAlign: "start",
  fontWeight: 500,
  color: "var(--fg-1)",
  padding: "2px var(--space-2) 2px 0",
};

const CELL: React.CSSProperties = {
  textAlign: "start",
  verticalAlign: "top",
  padding: "2px var(--space-2) 2px 0",
  overflowWrap: "anywhere",
};
