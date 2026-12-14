import * as m from "@shared/i18n/messages.generated";
import { Button } from "../design";
import { useCopied } from "./DevicesLinks";
import { SettingError } from "./settingRows";

/**
 * The one line that lets a Linux package's updates install with no password
 * (docs/linux-packages.md, "Updates with no password"), run once at that
 * computer, with Copy beside it: on the Version row, on a far window's row
 * for the first mate's computer, and in Devices beside a work computer's
 * password update.
 */
export function PasswordFreeLine({ lead, line }: { lead: string; line: string }) {
  const [copied, copy] = useCopied();
  return (
    <div
      data-password-free-line=""
      style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}
    >
      <div style={{ fontSize: "var(--text-sm)", color: "var(--fg-2)" }}>{lead}</div>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
        <code
          style={{
            flex: 1,
            minWidth: 0,
            fontFamily: "var(--font-mono)",
            fontSize: "var(--text-sm)",
            color: "var(--fg-1)",
            background: "var(--bg-2)",
            border: "1px solid var(--line-1)",
            borderRadius: "var(--radius-s)",
            padding: "var(--space-2) var(--space-3)",
            userSelect: "all",
            overflowWrap: "anywhere",
          }}
        >
          {line}
        </code>
        <Button size="sm" variant="secondary" type="button" onClick={() => void copy(line)}>
          {copied === "copied" ? m.settingsDevicesCopied() : m.devicesPackageLineCopy()}
        </Button>
      </div>
      {copied === "failed" && <SettingError error={m.settingsDevicesCopyCommandFailed()} />}
    </div>
  );
}
