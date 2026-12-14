import type { FileView } from "@shared/fileViewer";
import { useState, useSyncExternalStore } from "react";
import { cardFileNotSavedWords, cardFileSavedWords } from "../cards/cardFileWords";
import { FileViewer } from "../cards/FileViewer";
import { giveFocusBack } from "../plugins/frames/frameFocus";

/**
 * A file a panel's server kept, shown in the app's own viewer
 * (docs/personal-panels.md, "Files a panel shows"): a page of the panel asks
 * with `props.files.show(id)`, which opens it here only from the captain's
 * own click or key in that page (`framePanelActions`). The panel's frame
 * never loads the file: the viewer reads it through the core, from that
 * panel's own kept files alone. The view opens before anything shows, so a
 * file the panel does not keep shows nothing at all. One file shows at a
 * time; Close gives focus back to the frame that asked.
 */

type Showing = {
  panel: string;
  fileId: string;
  view: FileView;
  frame: HTMLIFrameElement | null;
  seq: number;
};

let showing: Showing | null = null;
let shown = 0;
const listeners = new Set<() => void>();

function set(next: Showing | null): void {
  showing = next;
  for (const listener of listeners) listener();
}

/**
 * Opens `fileId` of `panel`'s kept files in the viewer, in place of any shown
 * now; false, with nothing shown, when the panel does not keep it.
 */
export async function showPanelFile(
  panel: string,
  fileId: string,
  frame: HTMLIFrameElement | null,
): Promise<boolean> {
  const view = await window.infinitary.plugins.viewKeptFile(panel, fileId);
  if ("refused" in view) return false;
  shown += 1;
  set({ panel, fileId, view, frame, seq: shown });
  return true;
}

/**
 * Closes the shown file, if any. A window whose control goes off shows none
 * of the first mate's files (docs/view.md, "A computer that cannot control").
 */
export function closePanelFile(): void {
  if (showing) set(null);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function PanelFileViewer() {
  const current = useSyncExternalStore(subscribe, () => showing);
  if (!current) return null;
  return <ShownFile key={current.seq} showing={current} />;
}

function ShownFile({ showing: current }: { showing: Showing }) {
  const [saving, setSaving] = useState(false);
  const [saveLine, setSaveLine] = useState<string | undefined>(undefined);
  const { panel, fileId, view, frame } = current;
  const { name } = view;
  return (
    <FileViewer
      name={name}
      open={() => Promise.resolve(view)}
      saving={saving}
      saveLine={saveLine}
      onSave={() => {
        if (saving) return;
        setSaving(true);
        window.infinitary.plugins
          .saveKeptFile(panel, fileId)
          .then(
            (saved) => setSaveLine(cardFileSavedWords(saved.savedAs)),
            () => setSaveLine(cardFileNotSavedWords(name)),
          )
          .finally(() => setSaving(false));
      }}
      onClose={() => {
        if (showing?.seq === current.seq) set(null);
        giveFocusBack(frame);
      }}
    />
  );
}
