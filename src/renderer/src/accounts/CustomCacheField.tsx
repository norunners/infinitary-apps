import {
  type CustomApiView,
  type CustomCacheReason,
  type CustomCapabilityProfile,
  customCacheReason,
  customDefaultCacheRetention,
  customUnprofiledRetentions,
} from "@shared/customApi";
import * as m from "@shared/i18n/messages.generated";
import { useId } from "react";

type Retention = "none" | "short" | "long";

/** The API protocols' own names, as the form's protocol field shows them. */
const PROTOCOL_NAMES: Record<CustomApiView["protocol"], string> = {
  // i18n-exempt: the API protocols' own names
  "openai-completions": "Chat Completions",
  // i18n-exempt: the API protocols' own names
  "openai-responses": "Responses",
  // i18n-exempt: the API protocols' own names
  "anthropic-messages": "Anthropic Messages",
};

function reasonWords(reason: CustomCacheReason, protocol: CustomApiView["protocol"]): string {
  switch (reason.kind) {
    case "needs-caching-profile":
      return m.accountsCustomApiCacheNeedsProfile({ protocol: PROTOCOL_NAMES[protocol] });
    case "needs-long-profile":
      return m.accountsCustomApiCacheNeedsLongProfile();
    case "profile-lacks":
      return reason.off.length > 1
        ? m.accountsCustomApiCacheProfileNoCaching()
        : reason.off[0] === "short"
          ? m.accountsCustomApiCacheProfileNoShort()
          : m.accountsCustomApiCacheProfileNoLong();
  }
}

/**
 * A model line's Cache retention field. The options its protocol and picked
 * profile do not allow stay listed but off, and one line under the field
 * names what would turn them on (docs/custom-api.md, "Checked reasoning and
 * cache settings").
 */
export function CustomCacheField({
  name,
  value,
  reasoningProfile,
  profiles,
  protocol,
  locked,
  onChange,
}: {
  name: string;
  value: Retention | undefined;
  reasoningProfile: string | undefined;
  profiles: readonly CustomCapabilityProfile[];
  protocol: CustomApiView["protocol"];
  locked: boolean;
  onChange: (retention: Retention) => void;
}) {
  const reasonId = useId();
  const profileRetentions = profiles.find(
    (profile) => profile.id === reasoningProfile,
  )?.cacheRetentions;
  const offered = profileRetentions ?? customUnprofiledRetentions(protocol);
  const reason = customCacheReason(protocol, profileRetentions);
  return (
    <>
      <label className="fm-custom-field">
        <span>{m.accountsCustomApiCache()}</span>
        <select
          aria-label={m.accountsCustomApiCacheFor({ name })}
          aria-describedby={reason ? reasonId : undefined}
          disabled={locked}
          value={value ?? customDefaultCacheRetention(protocol)}
          onChange={(event) => onChange(event.target.value as Retention)}
        >
          {(["none", "short", "long"] as const).map((retention) => (
            <option key={retention} value={retention} disabled={!offered.includes(retention)}>
              {retention === "none"
                ? m.accountsCustomApiCacheNone()
                : retention === "short"
                  ? m.accountsCustomApiCacheShort()
                  : m.accountsCustomApiCacheLong()}
            </option>
          ))}
        </select>
      </label>
      {reason && (
        <p className="fm-custom-hint" id={reasonId} data-custom-cache-reason>
          {reasonWords(reason, protocol)}
        </p>
      )}
    </>
  );
}
