import type { CustomCapabilityProfile, CustomListedModel } from "@shared/customApi";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { focusWithRing } from "../design/focus";
import { FormInput } from "./FormInput";

type Sizes = { context: number; output: number };
const digits = (value: string) => Number(value.replace(/[^0-9]/g, "")) || 0;

/** A model line's context and output fields, in the row's two size columns. */
export function CustomSizeFields({
  contextId,
  name,
  sizes,
  invalid,
  locked,
  onChange,
}: {
  contextId: string;
  name: string;
  sizes: Sizes;
  /** Each field the line's failure marks. */
  invalid: { context: boolean; output: boolean };
  /** Each field a connection file states: it is the file's, never typed here. */
  locked: { context: boolean; output: boolean };
  onChange: (sizes: Partial<Sizes>) => void;
}) {
  return (
    <>
      <FormInput
        id={contextId}
        mono
        inputMode="numeric"
        aria-label={m.accountsCustomApiContextFor({ name })}
        invalid={invalid.context}
        placeholder={m.accountsCustomApiContext()}
        disabled={locked.context}
        value={sizes.context ? String(sizes.context) : ""}
        onChange={(event) => onChange({ context: digits(event.target.value) })}
      />
      <FormInput
        mono
        inputMode="numeric"
        aria-label={m.accountsCustomApiOutputFor({ name })}
        invalid={invalid.output}
        placeholder={m.accountsCustomApiOutput()}
        disabled={locked.output}
        value={sizes.output ? String(sizes.output) : ""}
        onChange={(event) => onChange({ output: digits(event.target.value) })}
      />
    </>
  );
}

/**
 * The picked profile's catalog sizes, offered to a line the server left
 * unsized (`docs/custom-api.md`, "Setup, models and selection"): only once the
 * server was asked - its list read, or Save marked the sizes unknown - and only
 * when the list's own entry for this line states neither size, so a size the
 * server states is never covered by the catalog's. Both fields must be blank,
 * so it never replaces a typed number. Nothing fills until pressed.
 */
export function CustomProfileSizes({
  contextId,
  name,
  line,
  profiles,
  listed,
  sizesUnknown,
  onUse,
}: {
  /** The line's context field, which takes focus once the press leaves the offer gone. */
  contextId: string;
  name: string;
  line: Sizes & { id: string; reasoningProfile?: string };
  profiles: readonly CustomCapabilityProfile[];
  /** The server's list as the draft last read it; undefined before any read. */
  listed: readonly CustomListedModel[] | undefined;
  /** Save marked this line's sizes unknown: the server was asked and stated none. */
  sizesUnknown: boolean;
  onUse: (sizes: Sizes) => void;
}) {
  const profile = profiles.find((entry) => entry.id === line.reasoningProfile);
  const entry = listed?.find((model) => model.id === line.id.trim());
  if (!listed && !sizesUnknown) return null;
  if (entry?.context || entry?.output) return null;
  if (line.context || line.output || !profile?.sizes) return null;
  const { sizes } = profile;
  return (
    <p className="fm-custom-hint fm-custom-sizes-offer" data-custom-profile-sizes>
      {m.accountsCustomApiProfileSizes({
        profile: profile.label,
        context: formatNumber(sizes.context),
        output: formatNumber(sizes.output),
      })}{" "}
      <button
        type="button"
        className="fm-custom-link"
        aria-label={m.accountsCustomApiUseProfileSizesFor({ name })}
        onClick={() => {
          onUse({ context: sizes.context, output: sizes.output });
          const field = document.getElementById(contextId);
          if (field) focusWithRing(field);
        }}
      >
        {m.accountsCustomApiUseProfileSizes()}
      </button>
    </p>
  );
}
