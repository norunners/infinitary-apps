import {
  type CustomApiView,
  type CustomCapabilityProfile,
  type CustomListedLevel,
  type CustomListedModel,
  type CustomReasoningWay,
  type CustomStatedReasoning,
  customDefaultCacheRetention,
  customExactProfile,
  customReasoningSwitch,
} from "@shared/customApi";
import { formatList } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { reasoningWord } from "@shared/reasoning";
import { Badge, Button } from "../design";

export function CustomReasoningStatus({
  way,
  unseen,
  reasonsOnItsOwn,
  checkedFind,
}: {
  way?: CustomReasoningWay;
  /** The way's levels were kept because the server accepted them, with no reply showing them. */
  unseen?: boolean;
  reasonsOnItsOwn?: boolean;
  checkedFind?: boolean;
}) {
  if (way && unseen) return <Badge>{m.accountsCustomApiReasoningUnseen()}</Badge>;
  if (way)
    return (
      <Badge tone="ok">
        {customReasoningSwitch(way)
          ? m.accountsCustomApiReasoningSwitch()
          : m.accountsCustomApiReasoningFollows()}
      </Badge>
    );
  if (reasonsOnItsOwn) return <Badge>{m.accountsCustomApiReasonsOnItsOwn()}</Badge>;
  return checkedFind ? <Badge>{m.accountsCustomApiReasoningOff()}</Badge> : null;
}

function customReasoningWayLabel(way: CustomReasoningWay): string {
  switch (way) {
    case "effort":
      return m.accountsCustomApiReasoningWayEffort();
    case "chat-template":
      return m.accountsCustomApiReasoningWayChatTemplate();
    case "top-level":
      return m.accountsCustomApiReasoningWayTopLevel();
    case "deepseek":
      return m.accountsCustomApiReasoningWayDeepSeek();
    case "responses":
      return "Responses"; // i18n-exempt: API protocol name
    case "messages":
      return "Anthropic Messages"; // i18n-exempt: API protocol name
  }
}

type ProfileChoice = { reasoningProfile?: string; reasoningChoice?: "find" | "own" };
/** A person's pick of a line's reasoning: it is never replaced on its own, and resets the cache. */
type PickedReasoning = ProfileChoice & {
  profileChosen: true;
  statedReasoning: undefined;
  cacheRetention: NonNullable<CustomApiView["models"][number]["cacheRetention"]>;
};
type ReasoningLine = ProfileChoice & {
  id: string;
  statedReasoning?: CustomStatedReasoning;
  state?: "run" | "ok" | "bad";
  reasonsOnItsOwn?: boolean;
};

/**
 * Find is the default for a line no profile matches exactly; on a line one
 * does, it stays once the person picked it, as the press after a refused
 * profile does.
 */
export function canFindCustomReasoning(
  model: Pick<ReasoningLine, "id" | "statedReasoning" | "reasoningChoice">,
  profiles: readonly CustomCapabilityProfile[],
  protocol: CustomApiView["protocol"],
): boolean {
  return (
    (!model.statedReasoning || Boolean(model.statedReasoning.discovered)) &&
    (model.reasoningChoice === "find" || !customExactProfile(profiles, protocol, model.id))
  );
}

/** The words under a line's Reasoning and Cache retention: what Find sends, or what Save checks. */
export function CustomReasoningHint({
  model,
  defined,
  profiles,
  protocol,
}: {
  model: ReasoningLine;
  defined: boolean;
  profiles: readonly CustomCapabilityProfile[];
  protocol: CustomApiView["protocol"];
}) {
  return (
    <p className="fm-custom-hint">
      {!defined &&
      !model.reasoningProfile &&
      model.reasoningChoice !== "own" &&
      (model.statedReasoning?.discovered || canFindCustomReasoning(model, profiles, protocol))
        ? m.accountsCustomApiFindReasoningHint()
        : m.accountsCustomApiCapabilityHint()}
    </p>
  );
}

/**
 * A check refused the settings the line's profile sends and was answered
 * without them: told at the Reasoning field, with one press to Find when
 * checking. The profile stays picked until the person presses it.
 */
export function CustomReasoningRefused({
  text,
  locked,
  onFind,
}: {
  text?: string;
  locked: boolean;
  onFind: (picked: PickedReasoning) => void;
}) {
  return text ? (
    <p role="alert" className="fm-custom-field-error" data-custom-reasoning-refused>
      {text}
      {!locked && (
        <Button
          variant="secondary"
          size="sm"
          onClick={() =>
            // The answered request sent no cache field either, so Find starts with none.
            onFind({
              reasoningProfile: undefined,
              reasoningChoice: "find",
              profileChosen: true,
              statedReasoning: undefined,
              cacheRetention: "none",
            })
          }
        >
          {m.accountsCustomApiFindReasoning()}
        </Button>
      )}
    </p>
  ) : null;
}

export function CustomReasoningPicker({
  name,
  model,
  locked,
  profiles,
  protocol,
  onPick,
}: {
  name: string;
  model: ReasoningLine;
  locked: boolean;
  profiles: readonly CustomCapabilityProfile[];
  protocol: CustomApiView["protocol"];
  onPick: (picked: PickedReasoning) => void;
}) {
  const canFind = !locked && canFindCustomReasoning(model, profiles, protocol);
  return (
    <label className="fm-custom-field">
      <span className="fm-custom-field-head">
        {m.accountsCustomApiReasoning()}
        <CustomReasoningStatus
          way={model.state === "ok" ? model.statedReasoning?.discovered : undefined}
          unseen={model.statedReasoning?.unseen}
          reasonsOnItsOwn={model.reasonsOnItsOwn}
          checkedFind={model.state === "ok" && model.reasoningChoice === "find"}
        />
      </span>
      <select
        aria-label={m.accountsCustomApiReasoningFor({ name })}
        disabled={locked}
        value={
          model.reasoningProfile ??
          (model.statedReasoning?.discovered
            ? "saved"
            : canFind && model.reasoningChoice !== "own"
              ? "find"
              : "")
        }
        onChange={(event) => {
          const value = event.currentTarget.value;
          onPick({
            reasoningProfile: value && value !== "find" ? value : undefined,
            reasoningChoice: value === "find" ? "find" : value ? undefined : "own",
            profileChosen: true,
            statedReasoning: undefined,
            cacheRetention: customDefaultCacheRetention(protocol),
          });
        }}
      >
        {model.statedReasoning?.discovered && (
          <option value="saved" disabled>
            {m.accountsCustomApiSavedReasoning()}
          </option>
        )}
        {canFind && <option value="find">{m.accountsCustomApiFindReasoning()}</option>}
        <option value="">
          {model.statedReasoning && !model.statedReasoning.discovered
            ? m.accountsCustomApiFileReasoning()
            : m.accountsCustomApiReasoningOff()}
        </option>
        {profiles
          .filter((profile) => profile.protocol === protocol)
          .map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.label}
            </option>
          ))}
        {model.reasoningProfile &&
          !profiles.some((profile) => profile.id === model.reasoningProfile) && (
            <option value={model.reasoningProfile}>{model.reasoningProfile}</option>
          )}
      </select>
    </label>
  );
}

export function CustomReasoningDetail({ way }: { way?: CustomReasoningWay }) {
  return way ? (
    <details className="fm-custom-hint">
      <summary>{m.accountsCustomApiReasoningDetail()}</summary>
      <span>{customReasoningWayLabel(way)}</span>
    </details>
  ) : null;
}

/**
 * What the server's list says about a line's reasoning: the levels it names,
 * while the line will find its reasoning on Save, and once Find kept a way
 * from them, the ones the server refused.
 */
export function CustomListedLevels({
  model,
  listed,
  profiles,
  protocol,
}: {
  model: ReasoningLine;
  listed?: readonly CustomListedModel[];
  profiles: readonly CustomCapabilityProfile[];
  protocol: CustomApiView["protocol"];
}) {
  const words = (levels: readonly CustomListedLevel[]) =>
    formatList(levels.map((level) => reasoningWord({ level })));
  const refused = model.statedReasoning?.discovered ? model.statedReasoning.refused : undefined;
  if (refused?.length)
    return (
      <p className="fm-custom-hint" data-custom-listed-levels="refused">
        {m.accountsCustomApiServerRefusedLevels({ levels: words(refused) })}
      </p>
    );
  const levels = listed?.find((entry) => entry.id === model.id)?.reasoningLevels;
  const finds =
    !model.reasoningProfile &&
    model.reasoningChoice !== "own" &&
    !model.statedReasoning?.discovered &&
    canFindCustomReasoning(model, profiles, protocol);
  return finds && levels ? (
    <p className="fm-custom-hint" data-custom-listed-levels="listed">
      {m.accountsCustomApiServerListsLevels({ levels: words(levels) })}
    </p>
  ) : null;
}
