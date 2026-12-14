import * as m from "@shared/i18n/messages.generated";
import type { ImageGenerationRow } from "@shared/imageGeneration";
import { useEffect } from "react";
import { Switch } from "../design";
import { ROW_GAP, SECTION_GAP, SETTINGS_QUIET_TEXT, SectionLabel, SettingRow } from "./settingRows";
import { useDeviceSignIns } from "./useDeviceSignIns";
import { useSettingSave } from "./useSettingSave";

/** Each row's name, what it spends and where its prompts go. */
const ROW_WORDS: Record<
  ImageGenerationRow,
  { name: () => string; uses: () => string; where: () => string }
> = {
  codex: {
    // i18n-exempt: a product's own name
    name: () => "Codex",
    uses: () => m.settingsImageGenerationCodexUses(),
    where: () => m.settingsImageGenerationCodexWhere(),
  },
  grok: {
    // i18n-exempt: a product's own name
    name: () => "Grok",
    uses: () => m.settingsImageGenerationGrokUses(),
    where: () => m.settingsImageGenerationGrokWhere(),
  },
};

/**
 * The Image generation list (docs/image-generation.md): what crewmates make
 * pictures with, each with a switch. The Codex row shows only while a Codex
 * account on a paid plan is connected here or on a computer that runs work,
 * and the Grok row while a Grok subscription that is on is, so the list is
 * read again whenever those accounts or their plans change
 * (`accountsKey` here, `thereKey` on the computers), and its block is
 * hidden while no row shows. Saves queue in order, so the switch
 * stays enabled and keeps keyboard focus.
 */
export function ImageGenerationSection({ accountsKey }: { accountsKey: string }) {
  const save = useSettingSave(() => window.infinitary.settings.getImageGeneration());
  const thereKey = useDeviceSignIns()
    .flatMap((device) => [
      ...(device.signIns?.accounts ?? []).map(
        (account) => `${account.providerId}:${account.id}:${account.enabled ? 1 : 0}`,
      ),
      ...(device.signIns?.quota?.providers ?? []).map(
        (row) => `${row.accountId ?? ""}:${row.plan ?? ""}`,
      ),
    ])
    .join(",");
  // biome-ignore lint/correctness/useExhaustiveDependencies: the keys are the reason to read again
  useEffect(() => {
    void save.refresh();
  }, [save.refresh, accountsKey, thereKey]);
  if (!save.value) return null;
  const rows = save.value.rows;
  // Read, with no row to show: a hidden block takes no room on the board.
  if (rows.length === 0) return <section data-intelligence-block="image-generation" hidden />;
  return (
    // A section of its own under Web search: the board spaces its blocks by
    // a row's gap, so the rest of a section's gap is added here.
    <section
      data-intelligence-block="image-generation"
      style={{
        display: "flex",
        flexDirection: "column",
        marginBlockEnd: `calc(${SECTION_GAP} - ${ROW_GAP})`,
      }}
    >
      <SectionLabel>{m.settingsImageGenerationHeading()}</SectionLabel>
      <p
        style={{
          margin: 0,
          marginBottom: ROW_GAP,
          fontSize: "var(--text-sm)",
          color: SETTINGS_QUIET_TEXT,
        }}
      >
        {m.settingsImageGenerationIntro()}
      </p>
      <div style={{ display: "flex", flexDirection: "column", gap: ROW_GAP }}>
        {rows.map((row, index) => {
          const words = ROW_WORDS[row.id];
          const name = words.name();
          return (
            <SettingRow
              key={row.id}
              id={`image-generation-${row.id}`}
              // One error line, under the last row, so a failed save shows once.
              error={index === rows.length - 1 ? save.error : null}
              title={name}
              description={`${words.uses()} · ${words.where()}`}
              control={
                <Switch
                  aria-label={m.settingsImageGenerationAllow({ source: name })}
                  checked={row.allowed}
                  onChange={(allowed) =>
                    void save.save(() =>
                      window.infinitary.settings.setImageGeneration(row.id, allowed).catch(() => {
                        throw new Error(m.settingsImageGenerationSaveFailed());
                      }),
                    )
                  }
                />
              }
            />
          );
        })}
      </div>
    </section>
  );
}
