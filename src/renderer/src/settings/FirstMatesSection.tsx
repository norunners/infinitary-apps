import type { FirstMateRow, FirstMatesView } from "@shared/firstMates";
import * as m from "@shared/i18n/messages.generated";
import { useEffect, useState } from "react";
import { useShellStore } from "../app/store";
import { Button } from "../design";
import { reachTone, reachWords } from "../devices/FirstMateSwitcher";
import { JoinAnotherMac } from "../devices/JoinAnotherMac";
import { isView, type ViewMac } from "../devices/viewWords";
import "./devices.css";
import { SECTION_GAP, SectionLabel } from "./settingRows";

/**
 * Settings -> Devices' first section (design skill
 * `components/devices/DevicesTab`, "Your first mates"; docs/view.md,
 * "Several first mates"): each first mate this computer keeps, with Switch on
 * every one the window does not show and Leave on the shown one when it is
 * another computer's, then Add another first mate. A computer that keeps
 * only one other computer's first mate shows today's Controlling row
 * instead, and this section holds only Add another first mate.
 */
export function FirstMatesSection({ addOnly = false }: { addOnly?: boolean }) {
  const view = useShellStore((s) => s.firstMates);
  const thisMac = useShellStore((s) => s.thisMac);
  // Opening the section reads the list fresh: each one's reach from its live link, and whether a join keeps the others.
  useEffect(() => {
    void window.infinitary.devices
      .firstMates()
      .then((firstMates) => useShellStore.setState({ firstMates }))
      .catch(() => {});
  }, []);
  if (!view) return null;
  return (
    <FirstMatesSectionView
      view={view}
      mac={isView(thisMac) ? thisMac : null}
      addOnly={addOnly}
      onShow={(id) => void window.infinitary.devices.showFirstMate(id).catch(() => undefined)}
      onLeave={() => window.infinitary.devices.leave()}
    />
  );
}

export type FirstMatesSectionViewProps = {
  view: FirstMatesView;
  /** The shown first mate's state where it is another computer's, which its Leave question reads. */
  mac: ViewMac | null;
  addOnly?: boolean;
  onShow: (id: string) => void;
  onLeave: () => Promise<unknown>;
};

export function FirstMatesSectionView({
  view,
  mac,
  addOnly = false,
  onShow,
  onLeave,
}: FirstMatesSectionViewProps) {
  const add = (
    <div data-first-mates-add="" style={{ marginTop: addOnly ? SECTION_GAP : "var(--space-3)" }}>
      <JoinAnotherMac
        another
        followStatus={{
          afterAdd: "keeps",
          joins: view.joinsByAddress,
          pastes: true,
          outside: false,
        }}
      />
    </div>
  );
  if (addOnly) return add;
  return (
    <div data-first-mates="" style={{ marginBottom: SECTION_GAP }}>
      <SectionLabel>{m.settingsFirstMatesLabel()}</SectionLabel>
      <div className="fm-devices-say">{m.settingsFirstMatesSay()}</div>
      <div className="fm-devices-box">
        {view.rows.map((row) => (
          <FirstMateRowView
            key={row.id}
            row={row}
            shown={row.id === view.shown}
            mac={row.id === view.shown ? mac : null}
            onShow={() => onShow(row.id)}
            onLeave={onLeave}
          />
        ))}
      </div>
      {add}
    </div>
  );
}

function FirstMateRowView({
  row,
  shown,
  mac,
  onShow,
  onLeave,
}: {
  row: FirstMateRow;
  shown: boolean;
  mac: ViewMac | null;
  onShow: () => void;
  onLeave: () => Promise<unknown>;
}) {
  const [asking, setAsking] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const away = mac !== null && (mac.contact === "lost" || mac.contact === "closed");
  const tone = away ? "warn" : reachTone(row);
  const detail = [
    reachWords(row),
    row.runsWork ? m.settingsFirstMatesRunsWork() : null,
    row.listedAsWork ? m.settingsFirstMatesListedAsWork({ name: row.name }) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  if (asking)
    return (
      <div
        className="fm-devices-row"
        data-first-mate-row={row.id}
        data-first-mate-shown={shown || undefined}
        data-leaving={row.name}
      >
        <span className="fm-devices-dot" data-tone={away ? undefined : "ok"} />
        <span className="fm-devices-text">
          <span className="fm-devices-question">
            {row.runsWork
              ? m.settingsControllingLeaveRunsWork({ name: row.name })
              : m.settingsControllingLeave({ name: row.name })}
          </span>
          {row.runsWork && !away && (
            <span className="fm-devices-question">
              {m.settingsControllingWorkGoes({ name: row.name })}
            </span>
          )}
          <span className="fm-devices-question">
            {away ? m.settingsControllingAway({ name: row.name }) : m.settingsControllingNewLink()}
          </span>
        </span>
        <Button
          variant="ghost"
          size="sm"
          autoFocus
          disabled={leaving}
          onClick={() => setAsking(false)}
        >
          {m.settingsControllingStay()}
        </Button>
        <Button
          variant="danger"
          size="sm"
          pending={leaving}
          pendingLabel={m.settingsControllingLeaving()}
          onClick={() => {
            setLeaving(true);
            // The window starts over on the first mate it shows next.
            void onLeave().catch(() => setLeaving(false));
          }}
        >
          {m.settingsControllingLeaveButton()}
        </Button>
      </div>
    );
  return (
    <div
      className="fm-devices-row"
      data-first-mate-row={row.id}
      data-first-mate-shown={shown || undefined}
    >
      <span className="fm-devices-dot" data-tone={tone} />
      <span className="fm-devices-text">
        <span className="fm-devices-name">{row.name}</span>
        <span className="fm-devices-detail">{detail}</span>
      </span>
      {!shown && row.reach !== "cannot-control" && (
        <Button
          variant="secondary"
          size="sm"
          aria-label={m.settingsFirstMatesSwitchNamed({ name: row.name })}
          onClick={onShow}
        >
          {m.settingsFirstMatesSwitch()}
        </Button>
      )}
      {shown && !row.own && (
        <Button
          variant="secondary"
          size="sm"
          aria-label={m.settingsControllingLeaveNamed({ name: row.name })}
          onClick={() => setAsking(true)}
        >
          {m.settingsControllingLeaveButton()}
        </Button>
      )}
    </div>
  );
}
