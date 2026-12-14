import {
  type ApprovedHook,
  type FoundHook,
  HOOK_TIMEOUT_DEFAULT_SECONDS,
  HOOK_TIMEOUT_MAX_SECONDS,
  type HookEvent,
  type HookFileText,
  type HookRow,
  type HooksChange,
  type HooksView,
  type OrganizationHookRow,
} from "@shared/hooks";
import * as m from "@shared/i18n/messages.generated";
import { useCallback, useEffect, useId, useState } from "react";
import { Badge, type BadgeTone, Button, Input, Switch } from "../design";
import { FIRSTMATE_SELECT_STYLE } from "./GeneralTab";
import {
  hookCallsWords,
  hookNotRunWords,
  hookSourceWords,
  hookStateWords,
  hookWhenWords,
  organizationProblemWords,
} from "./hooksWords";
import { PolicyLockedValue, PolicySourcesLine } from "./policyLock";
import { SETTINGS_QUIET_TEXT, SettingRow } from "./settingRows";

/**
 * Settings → General's Hooks (docs/hooks.md): the person's own Claude Code
 * hooks, run before and after each crewmate call on every model. Off by
 * default; turned on, it lists every hook found with exactly what would run
 * - when, which calls, the command, each file it names with its
 * fingerprint, its time limit and where it was found - and none runs until
 * the person presses its Turn on. A hook whose source changed since shows
 * Changed beside the copy that keeps running. An organization's hooks
 * from its policy list first, read-only with their sources, whatever the
 * switch says; while the policy keeps only those, the switch is locked off.
 */
export function HooksRow() {
  const [view, setView] = useState<HooksView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    const read = () =>
      void window.infinitary.settings
        .getHooks()
        .then((next) => {
          if (live) setView(next);
        })
        .catch(() => {});
    read();
    // The organization's hooks and its lock come from the policy, so a changed policy redraws the list.
    const stop = window.infinitary.policy.onChange(read);
    return () => {
      live = false;
      stop();
    };
  }, []);

  const change = useCallback((asked: HooksChange) => {
    setSaving(true);
    setError(null);
    void window.infinitary.settings
      .changeHooks(asked)
      .then(setView)
      .catch((caught: unknown) => {
        setError(caught instanceof Error ? caught.message : String(caught));
        // The list as it stands now, so a refusal over a changed hook shows the change.
        void window.infinitary.settings
          .getHooks()
          .then(setView)
          .catch(() => {});
      })
      .finally(() => setSaving(false));
  }, []);

  if (!view) return null;
  const managedOnly = view.managedOnly;
  const organization = view.organization ?? [];
  return (
    <SettingRow
      id="hooks"
      error={error}
      title={m.settingsHooks()}
      description={managedOnly ? m.settingsHooksManagedOnly() : m.settingsHooksDescription()}
      detail={
        managedOnly ? (
          <PolicySourcesLine policyKey="allowManagedHooksOnly" sources={managedOnly} />
        ) : undefined
      }
      control={
        managedOnly ? (
          <PolicyLockedValue>{m.settingsPolicyOff()}</PolicyLockedValue>
        ) : (
          <Switch
            aria-label={m.settingsHooks()}
            checked={view.enabled}
            disabled={saving}
            onChange={(enabled) => change({ kind: "enabled", enabled })}
          />
        )
      }
      below={
        organization.length > 0 || (view.enabled && !managedOnly) ? (
          <div
            data-hooks-list=""
            style={{
              flexBasis: "100%",
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-3)",
              marginTop: "var(--space-3)",
            }}
          >
            {organization.length > 0 ? <OrganizationHooks rows={organization} /> : null}
            {view.enabled && !managedOnly ? (
              <PersonalHooks view={view} saving={saving} change={change} />
            ) : null}
          </div>
        ) : null
      }
    />
  );
}

/** The person's own hooks while Hooks is on: where they run, each one found, and a way to write one. */
function PersonalHooks({
  view,
  saving,
  change,
}: {
  view: HooksView;
  saving: boolean;
  change: (asked: HooksChange) => void;
}) {
  return (
    <>
      <div style={{ fontSize: "var(--text-sm)", color: SETTINGS_QUIET_TEXT }}>
        {m.settingsHooksWhere()}
      </div>
      {view.rows.length === 0 ? (
        <div style={{ fontSize: "var(--text-sm)", color: SETTINGS_QUIET_TEXT }}>
          {m.settingsHooksNone()}
        </div>
      ) : (
        view.rows.map((row) => (
          <HookEntry
            key={row.hook.id}
            row={row}
            saving={saving}
            change={change}
            written={view.written.some((each) => row.hook.id === `settings-${each.id}`)}
          />
        ))
      )}
      <WriteHook saving={saving} change={change} />
    </>
  );
}

/** The organization's hooks, read-only: what each runs and when, and the policy sources that name it. */
function OrganizationHooks({ rows }: { rows: readonly OrganizationHookRow[] }) {
  return (
    <div
      data-hooks-organization=""
      style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}
    >
      <div style={{ fontSize: "var(--text-base)", color: "var(--fg-1)" }}>
        {m.settingsHooksOrganization()}
      </div>
      <div style={QUIET}>{m.settingsHooksOrganizationNote()}</div>
      <div style={QUIET}>{m.settingsHooksOrganizationClaudeNote()}</div>
      {rows.map((row) => (
        <div
          key={row.id}
          data-organization-hook={row.id}
          data-hook-state={row.notRun ? "not-run" : row.problem ? "stops" : "runs"}
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-2)",
            padding: "var(--space-3)",
            border: "1px solid var(--line-1)",
            borderRadius: "var(--radius-m)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }}>
            <div
              style={{ flex: 1, minWidth: 0, fontSize: "var(--text-base)", color: "var(--fg-1)" }}
            >
              {row.notRun === "event"
                ? hookWhenWords(row.event)
                : m.settingsHooksWhenCalls({
                    when: hookWhenWords(row.event),
                    calls: hookCallsWords(row.problem === "matcher" ? "" : row.matcher),
                  })}
            </div>
            {row.notRun ? (
              <Badge tone="neutral">{m.settingsHooksStateNotRun()}</Badge>
            ) : row.problem ? (
              <Badge tone="warn">{m.settingsHooksOrganizationStops()}</Badge>
            ) : (
              <Badge tone="ok" dot>
                {m.settingsHooksOrganizationRuns()}
              </Badge>
            )}
          </div>
          {row.notRun ? <div style={QUIET}>{hookNotRunWords(row.notRun)}</div> : null}
          {row.problem ? <div style={QUIET}>{organizationProblemWords(row.problem)}</div> : null}
          {row.if !== undefined && !row.notRun ? (
            <div style={QUIET} data-hook-if="">
              {m.settingsHooksIfIgnored({ rule: row.if })}
            </div>
          ) : null}
          {row.command ? (
            <div style={MONO_BLOCK} data-hook-command="">
              {row.command}
            </div>
          ) : null}
          <div style={QUIET}>{m.settingsHooksTimeLimit({ seconds: String(row.timeout) })}</div>
          <PolicySourcesLine policyKey="hooks" sources={row.sources} />
        </div>
      ))}
    </div>
  );
}

const STATE_TONE: Record<HookRow["state"], BadgeTone> = {
  on: "ok",
  off: "outline",
  changed: "warn",
  removed: "warn",
};

const MONO_BLOCK = {
  fontFamily: "var(--font-mono)",
  fontSize: "var(--text-sm)",
  color: "var(--fg-1)",
  background: "var(--bg-2)",
  border: "1px solid var(--line-1)",
  borderRadius: "var(--radius-m)",
  padding: "var(--space-2) var(--space-3)",
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
} as const;

const QUIET = { fontSize: "var(--text-sm)", color: SETTINGS_QUIET_TEXT } as const;

/** What a hook runs: its command, each file it names with its fingerprint and a way to read it, and its time limit. */
function HookRuns({ hook }: { hook: Pick<FoundHook, "id" | "command" | "files" | "timeout"> }) {
  return (
    <>
      <div style={MONO_BLOCK} data-hook-command="">
        {hook.command}
      </div>
      {hook.files.map((file) => (
        <HookFileLine key={file.path} id={hook.id} file={file} />
      ))}
      <div style={QUIET}>{m.settingsHooksTimeLimit({ seconds: String(hook.timeout) })}</div>
    </>
  );
}

/** One file a hook names, which the person can read before they turn the hook on. */
function HookFileLine({ id, file }: { id: string; file: FoundHook["files"][number] }) {
  const [read, setRead] = useState<HookFileText | "reading" | undefined>(undefined);
  const shown = read !== undefined;
  const toggle = () => {
    if (shown) {
      setRead(undefined);
      return;
    }
    setRead("reading");
    void window.infinitary.settings
      .readHookFile(id, file.sha256)
      .then(setRead)
      .catch(() => setRead(null));
  };
  return (
    <div
      data-hook-file={file.sha256}
      style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }}>
        <div
          style={{
            ...QUIET,
            flex: 1,
            minWidth: 0,
            fontFamily: "var(--font-mono)",
            overflowWrap: "anywhere",
          }}
        >
          {m.settingsHooksFile({ path: file.path, fingerprint: file.sha256.slice(0, 16) })}
        </div>
        <Button size="sm" variant="ghost" aria-expanded={shown} onClick={toggle}>
          {shown ? m.settingsHooksHideFile() : m.settingsHooksReadFile()}
        </Button>
      </div>
      {read === null ? <div style={QUIET}>{m.settingsHooksFileUnreadable()}</div> : null}
      {read && read !== "reading" && read.binary ? (
        <div style={QUIET}>{m.settingsHooksFileNotText()}</div>
      ) : null}
      {read && read !== "reading" && !read.binary ? (
        <pre
          data-hook-file-text=""
          style={{ ...MONO_BLOCK, margin: 0, maxHeight: 320, overflow: "auto" }}
        >
          {read.text}
        </pre>
      ) : null}
    </div>
  );
}

function HookEntry({
  row,
  saving,
  change,
  written,
}: {
  row: HookRow;
  saving: boolean;
  change: (asked: HooksChange) => void;
  written: boolean;
}) {
  const { hook, state, approved } = row;
  const id = hook.id;
  const fingerprint = hook.fingerprint;
  return (
    <div
      data-hook={id}
      data-hook-state={hook.notRun ? "not-run" : state}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-2)",
        padding: "var(--space-3)",
        border: "1px solid var(--line-1)",
        borderRadius: "var(--radius-m)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: "var(--text-base)", color: "var(--fg-1)" }}>
            {hook.notRun === "event"
              ? hookWhenWords(hook.event)
              : m.settingsHooksWhenCalls({
                  when: hookWhenWords(hook.event),
                  calls: hookCallsWords(hook.matcher),
                })}
          </div>
          <div style={QUIET}>
            {hook.origin
              ? m.settingsHooksFoundIn({ source: hookSourceWords(hook), file: hook.origin })
              : hookSourceWords(hook)}
          </div>
        </div>
        {hook.notRun ? (
          <Badge tone="neutral">{m.settingsHooksStateNotRun()}</Badge>
        ) : (
          <Badge tone={STATE_TONE[state]} dot={state === "on"}>
            {hookStateWords(state)}
          </Badge>
        )}
        {!hook.notRun && state === "off" && fingerprint ? (
          <Button
            size="sm"
            variant="secondary"
            disabled={saving}
            onClick={() => change({ kind: "on", id, fingerprint })}
          >
            {m.settingsHooksTurnOn()}
          </Button>
        ) : null}
        {!hook.notRun && state === "changed" && fingerprint ? (
          <Button
            size="sm"
            variant="secondary"
            disabled={saving}
            onClick={() => change({ kind: "on", id, fingerprint })}
          >
            {m.settingsHooksTurnOnAgain()}
          </Button>
        ) : null}
        {state !== "off" ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={saving}
            onClick={() => change({ kind: "off", id })}
          >
            {m.settingsHooksTurnOff()}
          </Button>
        ) : null}
        {written ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={saving}
            onClick={() => change({ kind: "unwrite", id: id.slice("settings-".length) })}
          >
            {m.settingsHooksRemove()}
          </Button>
        ) : null}
      </div>
      {hook.notRun ? <div style={QUIET}>{hookNotRunWords(hook.notRun)}</div> : null}
      <HookRuns hook={hook} />
      {approved && state !== "on" ? <ApprovedCopy approved={approved} state={state} /> : null}
    </div>
  );
}

/** The copy that keeps running while its source changed or went. */
function ApprovedCopy({ approved, state }: { approved: ApprovedHook; state: HookRow["state"] }) {
  return (
    <div
      data-hook-approved=""
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-2)",
        paddingInlineStart: "var(--space-3)",
        borderInlineStart: "2px solid var(--warn)",
      }}
    >
      <div style={QUIET}>
        {state === "removed" ? m.settingsHooksRemovedNote() : m.settingsHooksChangedNote()}
      </div>
      <HookRuns hook={approved} />
    </div>
  );
}

/** A hook written here, in Claude Code's terms: when, which calls, the command and its time limit. */
function WriteHook({ saving, change }: { saving: boolean; change: (asked: HooksChange) => void }) {
  const [event, setEvent] = useState<HookEvent>("PreToolUse");
  const [matcher, setMatcher] = useState("");
  const [command, setCommand] = useState("");
  const [timeout, setTimeout] = useState("");
  const ids = useId();
  const seconds = timeout.trim() === "" ? undefined : Number(timeout);
  const valid =
    command.trim() !== "" &&
    (seconds === undefined ||
      (Number.isInteger(seconds) && seconds > 0 && seconds <= HOOK_TIMEOUT_MAX_SECONDS));
  const add = () => {
    if (!valid || saving) return;
    change({
      kind: "write",
      hook: {
        event,
        matcher: matcher.trim(),
        command: command.trim(),
        ...(seconds !== undefined ? { timeout: seconds } : {}),
      },
    });
    setMatcher("");
    setCommand("");
    setTimeout("");
  };
  return (
    <fieldset
      data-hooks-write=""
      style={{
        border: "1px solid var(--line-1)",
        borderRadius: "var(--radius-m)",
        padding: "var(--space-3)",
        margin: 0,
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-2)",
      }}
    >
      <legend style={{ ...QUIET, padding: "0 var(--space-1)" }}>{m.settingsHooksWrite()}</legend>
      <label style={QUIET}>
        {m.settingsHooksWriteWhen()}
        <select
          value={event}
          onChange={(each) => setEvent(each.target.value as HookEvent)}
          style={{ ...FIRSTMATE_SELECT_STYLE, display: "block", marginTop: "var(--space-1)" }}
        >
          <option value="PreToolUse">{m.settingsHooksBefore()}</option>
          <option value="PostToolUse">{m.settingsHooksAfter()}</option>
        </select>
      </label>
      <label style={QUIET} htmlFor={`${ids}-matcher`}>
        {m.settingsHooksWriteMatcher()}
        <Input
          id={`${ids}-matcher`}
          mono
          value={matcher}
          onChange={(each) => setMatcher(each.target.value)}
          onSend={add}
        />
      </label>
      <label style={QUIET} htmlFor={`${ids}-command`}>
        {m.settingsHooksWriteCommand()}
        <Input
          id={`${ids}-command`}
          mono
          value={command}
          onChange={(each) => setCommand(each.target.value)}
          onSend={add}
        />
      </label>
      <label style={QUIET} htmlFor={`${ids}-timeout`}>
        {m.settingsHooksWriteTimeout({ seconds: String(HOOK_TIMEOUT_DEFAULT_SECONDS) })}
        <Input
          id={`${ids}-timeout`}
          mono
          inputMode="numeric"
          value={timeout}
          onChange={(each) => setTimeout(each.target.value)}
          onSend={add}
        />
      </label>
      <div>
        <Button size="sm" variant="secondary" disabled={!valid || saving} onClick={add}>
          {m.settingsHooksWriteAdd()}
        </Button>
      </div>
    </fieldset>
  );
}
