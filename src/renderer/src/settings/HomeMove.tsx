import type { DeviceView } from "@shared/devices";
import { wordedDeviceLabel } from "@shared/devices";
import { KEEP_BOTH, type MoveLeave } from "@shared/firstMateRoles";
import type { HomeMoveGap, HomeMoveProgress, HomeMoveReady } from "@shared/homeMove";
import * as m from "@shared/i18n/messages.generated";
import { useEffect, useRef, useState } from "react";
import { Button } from "../design";
import { useHereAs } from "../devices/useFirstMatePlace";
import { MovePanel } from "./MovePanel";
import { ReadyAddress } from "./ReadyAddress";

/** What this computer keeps on once the first mate left it (`MoveLeave`). */
export function leaveLine(leave: MoveLeave): string {
  if (!leave.control) return m.settingsDevicesMoveLeavesNoControl();
  if (!leave.run) return m.settingsDevicesMoveLeavesNoRun();
  return m.settingsDevicesMoveLeavesBoth();
}

/** The steps after which the first mate is already stopping: no cancel from there. */
const PAST_CANCEL: readonly HomeMoveProgress["stage"][] = ["stopping", "arriving", "moved"];
const ENDED: readonly HomeMoveProgress["stage"][] = ["moved", "failed", "cancelled"];

/**
 * Which computer's Ready list is open, and the move's own progress, which
 * opens it again on whichever computer the move is going to.
 */
export function useHomeMove(devices: readonly DeviceView[]): {
  asking: string | null;
  /** What this computer keeps on once the first mate left, as the switch that opened the list said. */
  leave: MoveLeave;
  progress: HomeMoveProgress | null;
  ask: (deviceId: string | null, leave?: MoveLeave) => void;
} {
  const [asking, setAsking] = useState<string | null>(null);
  const [leave, setLeave] = useState<MoveLeave>(KEEP_BOTH);
  const [progress, setProgress] = useState<HomeMoveProgress | null>(null);
  useEffect(() => {
    const homeMove = window.infinitary?.devices?.homeMove;
    if (!homeMove) return;
    let heard = false;
    const off = homeMove.onProgress((next) => {
      heard = true;
      setProgress(next);
      setAsking(next.deviceId);
    });
    // A tab opened mid-move shows where it stands at once; a push heard
    // meanwhile is newer. A home without `home-move-steps` answers nothing.
    homeMove
      .now?.()
      .then((latest) => {
        if (heard || !latest) return;
        setProgress(latest);
        setAsking(latest.deviceId);
      })
      .catch(() => {});
    return off;
  }, []);
  useEffect(() => {
    if (asking && !progress && !devices.some((device) => device.id === asking)) setAsking(null);
  }, [asking, devices, progress]);
  return {
    asking,
    leave,
    progress,
    ask: (deviceId, kept = KEEP_BOTH) => {
      setAsking(deviceId);
      setLeave(kept);
      if (deviceId === null || (progress && ENDED.includes(progress.stage))) setProgress(null);
    },
  };
}

/** How much of the record crossed, in either pass: only the copy counts, in bytes, so it reads as a share. */
function countOf(progress: HomeMoveProgress): string | null {
  if (progress.total === undefined || progress.done === undefined || progress.total === 0)
    return null;
  return `${Math.min(100, Math.floor((progress.done / progress.total) * 100))}%`;
}

/**
 * Look for space to free under a Ready list line short of disk space (design
 * skill `components/devices/DevicesTab`, "Moving your first mate"): one press
 * asks the first mate for a read-only look on that computer, and the button
 * stays off for the rest of this list while the status line says so.
 */
export function LookForSpace({
  deviceId,
  label,
  gap,
}: {
  deviceId: string;
  /** The computer as its row names it, for the words when the press could not be sent. */
  label: string;
  gap: HomeMoveGap;
}) {
  const here = useHereAs();
  const [answer, setAnswer] = useState<{ ok: boolean; text: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const line = gap.id === "space" || gap.id === "space-here" ? gap.id : null;
  if (!gap.offer || !line) return null;
  const press = () => {
    setAsking(true);
    void window.infinitary.devices.homeMove
      .lookForSpace(deviceId, line)
      .then(setAnswer)
      .catch(() => setAnswer({ ok: false, text: m.settingsDevicesMoveCouldNot({ device: label }) }))
      .finally(() => setAsking(false));
  };
  return (
    <>
      <div className="fm-devices-aside-actions">
        <Button
          variant="secondary"
          size="sm"
          // Off, not disabled, so the keyboard keeps its place once the press is told.
          off={answer?.ok === true}
          {...(answer?.ok ? { note: here(answer.text) } : {})}
          pending={asking}
          onClick={press}
        >
          {m.settingsDevicesMoveLookForSpace()}
        </Button>
      </div>
      {answer && (
        <div
          className="fm-devices-aside-say"
          role={answer.ok ? "status" : "alert"}
          data-tone={answer.ok ? undefined : "warn"}
        >
          {here(answer.text)}
        </div>
      )}
    </>
  );
}

/**
 * Under the line saying the computer answered at none of its addresses, in
 * the move's Ready list and in the Ready to take over list beside it (design
 * skill `components/devices/DevicesTab`, "Moving your first mate"):
 * each address dialed, in mono, with why it did not answer, and the firewall's
 * command when that computer reported one.
 */
export function ReachTried({ gap }: { gap: HomeMoveGap }) {
  if (!gap.tried?.length && !gap.way) return null;
  return (
    <>
      {gap.tried?.length ? (
        <ul className="fm-devices-move-tried" data-home-move-tried="">
          {gap.tried.map(({ address, why }) => (
            <li key={address} className="fm-devices-move-tried-row">
              <span className="fm-devices-move-address">{address}</span>
              <span>{why}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {gap.way && <code className="fm-devices-firewall-way">{gap.way}</code>}
    </>
  );
}

/**
 * The Ready list under a computer's row (design skill
 * `components/devices/DevicesTab`, "Moving your first mate"): each gap on that
 * computer before the move, Move now while nothing blocks, and each step of
 * the move once it runs.
 */
export function HomeMoveQuestion({
  device,
  leave = KEEP_BOTH,
  progress,
  onClose,
}: {
  device: DeviceView;
  /** What this computer keeps on once the first mate runs on `device`. */
  leave?: MoveLeave;
  progress: HomeMoveProgress | null;
  onClose: () => void;
}) {
  const here = useHereAs();
  const label = wordedDeviceLabel(device);
  const [ready, setReady] = useState<HomeMoveReady | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [sureShown, setSure] = useState(false);
  const [checkedAddress, setCheckedAddress] = useState<string | null>(null);
  const [readyRead, setReadyRead] = useState(0);
  const notNow = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (checkedAddress) notNow.current?.focus();
  }, [checkedAddress]);
  const ours = progress?.deviceId === device.id ? progress : null;
  const running = ours !== null && !ENDED.includes(ours.stage);
  // biome-ignore lint/correctness/useExhaustiveDependencies: A refused start invalidates the current Ready list.
  useEffect(() => {
    if (running) return;
    let current = true;
    setReady(null);
    setCheckedAddress(null);
    window.infinitary.devices.homeMove
      .ready(device.id, leave)
      .then((answer) => {
        if (current) setReady(answer);
      })
      .catch(() => {
        if (current)
          setProblem((earlier) => earlier ?? m.settingsDevicesMoveCouldNot({ device: label }));
      });
    return () => {
      current = false;
    };
  }, [device.id, label, leave, readyRead, running]);
  const blocks = ready?.gaps.filter((gap) => gap.level === "blocks") ?? [];
  const move = () => {
    setStarting(true);
    setProblem(null);
    const refused = (text: string) => {
      setProblem(text);
      if (checkedAddress) {
        setCheckedAddress(null);
        setReady(null);
        setReadyRead((read) => read + 1);
      }
    };
    void window.infinitary.devices.homeMove
      .start(device.id, leave, checkedAddress ?? undefined)
      .then((answer) => {
        if (!answer.ok) refused(answer.text);
      })
      .catch(() => refused(m.settingsDevicesMoveCouldNot({ device: label })))
      .finally(() => setStarting(false));
  };
  const cancel = () => {
    void window.infinitary.devices.homeMove
      .cancel()
      .then((answer) => {
        if (!answer.ok) setProblem(answer.text);
      })
      .catch(() => {});
  };
  const startHere = () => {
    setProblem(null);
    void window.infinitary.devices.homeMove
      .startHere()
      .then((answer) => {
        if (!answer.ok) setProblem(answer.text);
      })
      .catch(() => setProblem(m.settingsDevicesMoveCouldNot({ device: label })))
      .finally(() => setSure(false));
  };
  const count = ours ? countOf(ours) : null;
  const panel = ours?.move ? ours : null;
  const stopped = ours?.stage === "failed" || ours?.stage === "cancelled";
  const sure = running && ours.startHere && sureShown;
  const actions = (
    <>
      {running && ours.startHere ? (
        sureShown ? (
          <>
            <Button size="sm" onClick={startHere}>
              {m.settingsDevicesMoveStartHereConfirm()}
            </Button>
            <Button variant="ghost" size="sm" autoFocus onClick={() => setSure(false)}>
              {m.settingsDevicesMoveKeepWaiting()}
            </Button>
          </>
        ) : (
          <Button variant="secondary" size="sm" onClick={() => setSure(true)}>
            {m.settingsDevicesMoveStartHere()}
          </Button>
        )
      ) : running ? (
        !PAST_CANCEL.includes(ours.stage) && (
          <Button variant="ghost" size="sm" onClick={cancel}>
            {m.settingsDevicesMoveCancel()}
          </Button>
        )
      ) : (
        <>
          {ours?.stage !== "moved" && (
            <Button
              size="sm"
              disabled={ready === null || blocks.length > 0}
              pending={starting}
              onClick={move}
            >
              {m.settingsDevicesMoveNow()}
            </Button>
          )}
          <Button variant="ghost" size="sm" autoFocus ref={notNow} onClick={onClose}>
            {m.settingsDevicesMoveNotNow()}
          </Button>
        </>
      )}
    </>
  );
  const problemLine = problem && (
    <div className="fm-devices-aside-say" data-tone="warn" role="alert">
      {here(problem)}
    </div>
  );
  const sureLine = sure && (
    <div className="fm-devices-aside-say" data-tone="warn" role="alert" data-home-move-sure="">
      {m.settingsDevicesMoveStartHereSure({ device: label })}
    </div>
  );
  if (panel?.move) {
    const waits = panel.move.steps.some((step) => step.state === "waiting");
    // The move's own words, where the rows cannot say them: a wait, a failure, a cancel, the start-here offer.
    const says = stopped || waits || panel.startHere === true;
    return (
      <div className="fm-devices-aside" data-home-move={device.id} data-stage={panel.stage}>
        {stopped && (
          <>
            <div className="fm-devices-question">
              {m.settingsDevicesMoveQuestion({ device: label })}
            </div>
            <div className="fm-devices-aside-say">
              {m.settingsDevicesMoveSay({ device: label })}
            </div>
            <div className="fm-devices-aside-say" data-home-move-switches="">
              {m.settingsDevicesMoveSwitchesOn({ device: label })} {leaveLine(leave)}
            </div>
          </>
        )}
        <MovePanel
          progress={panel}
          move={panel.move}
          computer={label}
          say={
            <>
              {says && (
                <div
                  className="fm-move-panel-say"
                  role="status"
                  data-tone={panel.stage === "failed" || waits ? "warn" : undefined}
                >
                  {here(panel.text)}
                </div>
              )}
              {/* The Ready list may have said the Secrets go: until the move ends, the panel says they stay. */}
              {panel.move.secretsStay && running && (
                <div className="fm-move-panel-say" data-home-move-secrets="">
                  {m.devicesMovePanelSecretsStay({ computer: label })}
                </div>
              )}
              {problemLine}
              {sureLine}
            </>
          }
          {...(stopped
            ? {}
            : {
                foot:
                  panel.stage === "moved"
                    ? m.devicesMovePanelFootMoved()
                    : PAST_CANCEL.includes(panel.stage)
                      ? m.devicesMovePanelFootStopped()
                      : m.devicesMovePanelFoot(),
              })}
          actions={actions}
        />
      </div>
    );
  }
  return (
    <div className="fm-devices-aside" data-home-move={device.id} data-stage={ours?.stage}>
      <div className="fm-devices-question">{m.settingsDevicesMoveQuestion({ device: label })}</div>
      <div className="fm-devices-aside-say">{m.settingsDevicesMoveSay({ device: label })}</div>
      <div className="fm-devices-aside-say" data-home-move-switches="">
        {m.settingsDevicesMoveSwitchesOn({ device: label })} {leaveLine(leave)}
      </div>
      {ours ? (
        // An older home sends no steps: its line says each step as before.
        <div
          className="fm-devices-aside-say fm-devices-move-step"
          role="status"
          data-tone={ours.stage === "failed" ? "warn" : undefined}
        >
          {here(ours.text)}
          {count && running && <span className="fm-devices-move-count">{count}</span>}
        </div>
      ) : ready === null && !problem ? (
        <div className="fm-devices-aside-say" role="status">
          {m.settingsDevicesMoveChecking({ device: label })}
        </div>
      ) : ready && ready.gaps.length === 0 ? (
        <div className="fm-devices-aside-say">{m.settingsDevicesMoveNothing()}</div>
      ) : ready ? (
        <ul className="fm-devices-move-gaps" data-home-move-gaps="">
          {ready.gaps.map((gap) => (
            <li key={gap.id} data-level={gap.level} data-tone={gap.tone} data-gap={gap.id}>
              {here(gap.text)}
              <ReachTried gap={gap} />
              {gap.id === "reach" && ready.canGiveAddress && (
                <ReadyAddress
                  deviceId={device.id}
                  name={label}
                  leave={leave}
                  accept={(address, answer) => {
                    setProblem(null);
                    setCheckedAddress(address);
                    setReady(answer);
                  }}
                />
              )}
              <LookForSpace deviceId={device.id} label={label} gap={gap} />
            </li>
          ))}
        </ul>
      ) : null}
      {checkedAddress && !ours && (
        <div className="fm-devices-aside-say" role="status">
          {m.devicesMoveGivenAddressReached({ name: label, address: checkedAddress })}
        </div>
      )}
      {problemLine}
      {sureLine}
      <div className="fm-devices-aside-actions">{actions}</div>
    </div>
  );
}
