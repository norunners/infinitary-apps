import type { ApprovalMode } from "@shared/approvalMode";
import * as m from "@shared/i18n/messages.generated";

/** Settings → General's Crew actions words (`CrewActionsRow.tsx`, docs/managed-policy.md, "Approval modes"). */

/** A mode's name as a person reads it. */
export function approvalModeWords(mode: ApprovalMode): string {
  switch (mode) {
    case "full":
      return m.settingsCrewActionsFull();
    case "auto":
      return m.settingsCrewActionsAuto();
    case "ask":
      return m.settingsCrewActionsAsk();
  }
}
