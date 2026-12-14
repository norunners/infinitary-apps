import { useEffect, useRef } from "react";
import { guardStrayFileDrops } from "../attachments/strayDrops";
import { closeCardFind, useCardFind } from "../cards/cardFind";
import { markShellPainted } from "../design/reveals";
import { CommandStoppedNotice } from "../devices/CommandStopped";
import { ViewPill } from "../devices/RemoteControl";
import { PanelDrafts } from "../personal/PanelDrafts";
import { closePanelFile, PanelFileViewer } from "../personal/PanelFileViewer";
import { guardFrameActivation } from "../plugins/frames/frameActivation";
import { giveHandedFocusBack, guardFrameFocus } from "../plugins/frames/frameFocus";
import { placeSidePanels, pluginHost, useContributions } from "../plugins/host";
import { PanelRemoveBar } from "../plugins/PanelRemoveBar";
import { PeekSummary } from "../plugins/point/PeekSummary";
import { Rail } from "../plugins/Rail";
import { useRailLayout } from "../plugins/railStore";
import { SettingsScreen } from "../settings/SettingsScreen";
import { CommandSearch } from "./CommandSearch";
import { ControlOffTakeOver } from "./ControlOffTakeOver";
import { cardReadyForCommands, cardStage } from "./cardStage";
import { followDictationKey } from "./dictationKey";
import { focusLanding } from "./focusLanding";
import { guardLostFocus } from "./focusRecovery";
import { HomeMate } from "./HomeMate";
import { HomePrompt } from "./HomePrompt";
import { HomeScreen } from "./HomeScreen";
import { guardHeldPresses } from "./heldKeys";
import { KeyReminder } from "./KeyReminder";
import { LocalYesSheet } from "./LocalYesSheet";
import { NextKeysHint } from "./NextKeysHint";
import {
  escapeToMaximizedCard,
  followNotTypingKeys,
  leaveMessageField,
  typingTarget,
} from "./notTypingKeys";
import { applyTheme } from "./preferences";
import { projectFocus } from "./projectFocus";
import { followShellCommands } from "./shellCommands";
import {
  conversationShown,
  isHeldEntry,
  LIST_LEAST,
  listRests,
  shownEntry,
  sideBySide,
  stackOf,
} from "./stack";
import { cameFrom, focusedColumn } from "./stage/columnFocus";
import { columnEscape } from "./stage/viewColumns";
import { useShellStore } from "./store";
import { TopBar } from "./TopBar";

export function App() {
  useEffect(() => guardStrayFileDrops(), []);
  useEffect(() => {
    const landing = focusLanding();
    const stopGuard = guardLostFocus(giveHandedFocusBack, landing);
    return () => {
      stopGuard();
      landing.stop();
    };
  }, []);
  useEffect(() => guardFrameFocus(), []);
  useEffect(() => guardFrameActivation(), []);
  useEffect(() => guardHeldPresses(), []);
  useEffect(() => followShellCommands(), []);
  useEffect(() => followNotTypingKeys(), []);
  const theme = useShellStore((s) => s.theme);
  const view = useShellStore((s) => s.view);
  const setView = useShellStore((s) => s.setView);
  const init = useShellStore((s) => s.init);
  // Under the notice of a command that stopped, nothing in the window is reached.
  const stopped = useShellStore((s) => s.thisMac?.role === "home" && Boolean(s.thisMac.command));
  const backButtonRef = useRef<HTMLButtonElement>(null);
  // The captain's layout (hidden panels, moved panels) is applied here,
  // over every registered panel, so a change the Firstmate writes lands on
  // the rails the moment the core pushes it (talk-to-personalize Step 1).
  const rails = placeSidePanels(useContributions(pluginHost.sidePanels), useRailLayout());

  useEffect(() => {
    markShellPainted();
    init();
  }, [init]);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => followDictationKey(), []);

  // Escape closes the one topmost thing that is open (docs/keyboard.md).
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      const store = useShellStore.getState();
      if (store.pickingDictationKey) return;
      if (event.key === "Escape") {
        // The top bar's open project row folds before anything else: it is
        // drawn over the rest, and a press anywhere outside it already folds
        // it. A row the pointer opened leaves focus where it was, such as the
        // message box, so the row's own Escape never hears this key
        // (docs/project-focus.md, "Opening and closing the row").
        if (
          store.view === "home" &&
          projectFocus.state().open &&
          !event.defaultPrevented &&
          !event.isComposing
        ) {
          projectFocus.setOpen(false);
          return;
        }
        // An Escape nothing else used closes Find in this card before it
        // changes the card (docs/keyboard.md, "Finding in the shown card").
        if (
          store.view === "home" &&
          useCardFind.getState().open &&
          !event.defaultPrevented &&
          !event.isComposing &&
          !store.recording
        ) {
          closeCardFind();
          return;
        }
        // An Escape nothing in the card used restores a maximized card
        // before anything else it would do (design skill ResponseCard,
        // "Maximize"); its own controls, the picture viewer and command
        // search use theirs first. With not-typing keys installed it goes
        // to the card and stops there instead, as one from the body does.
        const stage = cardStage();
        const shown = shownEntry(store);
        if (
          store.view === "home" &&
          stage?.maximized &&
          !event.defaultPrevented &&
          !store.recording
        ) {
          if (shown?.id !== stage.shownId || !cardReadyForCommands(store, stage.shownId)) return;
          if (escapeToMaximizedCard(event)) return;
          stage.toggleSize();
          return;
        }
        const untaken =
          !event.defaultPrevented &&
          !event.isComposing &&
          !store.recording &&
          !event.composedPath().some(typingTarget);
        // Side by side Escape goes back across the columns (docs/keyboard.md,
        // "Side-by-side views"): to the column focus came from, closing the
        // conversation where it stands in place of the list. On the card a
        // held view still hides and a card a tile opened still gives way.
        const column = store.view === "home" && sideBySide(store) ? focusedColumn() : null;
        const facts = {
          band: store.viewBand,
          count: stackOf(store).length,
          conversation: store.conversation != null,
        };
        if (column && column !== "stack" && untaken) {
          const back = columnEscape(facts, column, cameFrom(column));
          if (back.close) store.closeConversation();
          if (back.to) store.focusColumn(back.to);
          return;
        }
        if (column === "stack" && untaken && !isHeldEntry(shown)) {
          if (shown && store.conversation?.opened === shown.id) {
            store.returnToConversation();
            store.focusColumn("conversation");
            return;
          }
          const back = columnEscape(facts, "stack", cameFrom("stack"));
          if (back.to) {
            store.focusColumn(back.to);
            return;
          }
        }
        // The conversation closes on Escape, as a held view hides; the view it
        // stood over shows again (docs/renderer.md, "The center views").
        if (store.view === "home" && conversationShown(store)) {
          if (!cardReadyForCommands(store, shown?.id)) return;
          store.closeConversation();
        } else if (
          // A live card a conversation tile opened goes back to it; a field
          // keeps its own Escape.
          store.view === "home" &&
          shown !== undefined &&
          !isHeldEntry(shown) &&
          store.conversation?.opened === shown.id &&
          untaken
        ) {
          store.returnToConversation();
        } else if (store.view === "home" && isHeldEntry(shown) && !listRests(store)) {
          // A held view lit on the resting list is a row, not shown: Escape
          // there means only going back from an entry open in front of the list.
          if (!cardReadyForCommands(store, shown?.id)) return;
          // A panel's card hides on an Escape nothing in it used
          // (docs/ui-plugins.md, "A panel's cards"); one its own field took stays.
          if (shown?.panelCard && event.defaultPrevented) return;
          store.closeRecord();
          // Side by side the keyboard goes back to the column it came from.
          const back = column === "stack" ? columnEscape(facts, "stack", cameFrom("stack")) : null;
          if (back?.to) store.focusColumn(back.to);
        } else if (
          // A card opened in front of the list goes back to it (docs/renderer.md,
          // "The list view"); a field keeps its own Escape.
          store.view === "home" &&
          shown !== undefined &&
          store.cardView === "list" &&
          store.listOpen &&
          stackOf(store).length >= LIST_LEAST &&
          untaken
        ) {
          store.showList();
        } else if (store.recording) {
          store.abandonRecording();
        } else if (store.view === "settings") {
          store.setView("home");
        } else if (!event.defaultPrevented && !event.isComposing && !store.recordingKeys) {
          leaveMessageField();
        }
      }
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, []);

  // Landing in settings moves focus to the back control so keyboard users
  // are not stranded in the previous screen's tree.
  useEffect(() => {
    if (view === "settings") {
      backButtonRef.current?.focus();
    }
  }, [view]);

  const home = view === "home";
  // A window whose Can control is off shows none of the first mate's
  // board, cached cards included, only the note saying why
  // (docs/view.md, "A computer that cannot control").
  const controlOff = useShellStore(
    (s) => s.thisMac?.role === "view" && s.thisMac.controlOff === true,
  );
  const board = home && !controlOff;
  useEffect(() => {
    if (controlOff) closePanelFile();
  }, [controlOff]);

  // The home shell (D5): two dock rails frame a STAGE that holds the fixed
  // geometry. An empty rail is zero-width (design/styles.css), so with both
  // empty the stage is the whole window and nothing below moves. The rails
  // are home-only in v1; Settings keeps its own centred composition. The
  // activity feed is a panel on the left rail (phase 2, the built-in
  // plugin) - FYI lives in the feed (captain refinement 4a),
  // and the feed shows whenever it has lines, so an answered turn with zero
  // cards still leaves its trace there.
  return (
    <div
      inert={stopped}
      style={{
        position: "absolute",
        inset: 0,
        // The body paints the material tint or the void (design/styles.css); the
        // root stays clear so the window shows through it exactly once.
        background: "transparent",
        overflow: "hidden",
        fontFamily: "var(--font-ui)",
      }}
    >
      {/* Over the whole window: the command this window stood beside stopped (docs/run.md). */}
      <CommandStoppedNotice />
      {/* Another device waits for a yes at this computer (docs/managed-policy.md). */}
      <LocalYesSheet />
      {home && <HomeMate />}
      <div
        data-rail-row=""
        style={{
          position: "absolute",
          inset: 0,
          display: "flex",
          alignItems: "stretch",
          pointerEvents: "none",
        }}
      >
        {board && <Rail side="left" panels={rails.left} theme={theme} />}
        <div
          data-stage=""
          tabIndex={-1}
          style={{
            position: "relative",
            flex: 1,
            minWidth: 0,
            // Stage-relative sizes (cqw) for anything that must not assume
            // the stage is the window. Clicks pass through to the mate
            // behind; cards and Settings opt back in.
            containerType: "inline-size",
            pointerEvents: home ? "none" : "auto",
          }}
        >
          {board && <HomeScreen />}
          {view === "settings" && <SettingsScreen />}
        </div>
        {board && <Rail side="right" panels={rails.right} theme={theme} />}
      </div>
      {/* The panels crewmates are building, out of sight (docs/personal-panels.md, "Built apart"). */}
      {board && <PanelDrafts />}
      {board && <HomePrompt />}
      {board && <PanelRemoveBar />}
      {/* Above the rails, the cards and the input: a Tasks row's summary, or a
          task key's - in Settings too, where its keys rest the same way. */}
      {/* Crewmate summaries use this level only when the rails leave no clear place. */}
      <div data-summary-overlay-root="" />
      <PeekSummary />
      {/* Why changes are off on the Mac this one controls (docs/view.md). */}
      {home && <ViewPill />}
      {home && controlOff && <ControlOffTakeOver />}
      <TopBar
        view={view}
        onSettings={() => setView("settings")}
        onBack={() => setView("home")}
        backButtonRef={backButtonRef}
      />
      {/* The key a mouse click's command has, home or Settings, under the next keys. */}
      <KeyReminder />
      {/* The keys that may finish a two-key shortcut, home or Settings, under search. */}
      <NextKeysHint />
      {/* A file a panel's server kept, over the window on the captain's press in that panel. */}
      {!controlOff && <PanelFileViewer />}
      {/* Over everything, home or Settings: the window's commands by name. */}
      <CommandSearch />
    </div>
  );
}
