import { useShellStore } from "../app/store";

// A view reads what its home takes from `ThisMac`, which its program fills from each welcome
// (docs/view.md, "What the cards there read"); a card shown or answered asks the home nothing.

/** Notes need their home's additive reply field; do not silently drop them on an older home. */
export function useAnnotationHome(): boolean {
  return useShellStore((s) => s.thisMac?.role !== "view" || s.thisMac.cardAnnotations === true);
}

/**
 * A note's place and a note on a running page need a home that reads them (`card-note-places.md`):
 * a view of an older home offers neither, since that home would drop the place and send the rest.
 */
export function usePlacesHome(): boolean {
  return useShellStore((s) => s.thisMac?.role !== "view" || s.thisMac.notePlaces === true);
}

/**
 * A button's press carries the field's pictures, files and notes only to a home that reads them
 * (`choice-attachments.md`); against an older home the buttons wait until they went as a reply.
 */
export function useChoiceAttachmentsHome(): boolean {
  return useShellStore((s) => s.thisMac?.role !== "view" || s.thisMac.choiceAttachments === true);
}

/**
 * The Crewmate tab's box takes pictures and files only where its home reads them
 * (`crewmate-tab-files.md`): an older home would drop the files and refuse a line of pictures alone.
 */
export function useCrewmateFilesHome(): boolean {
  return useShellStore((s) => s.thisMac?.role !== "view" || s.thisMac.crewmateFiles === true);
}
