/**
 * The display the work mode drew for itself on Linux, an Xvfb nobody sees
 * (src/main/ownDisplay.ts), and the person's own `DISPLAY` and `XAUTHORITY`
 * it replaced in this process's environment, if any; undefined when it uses
 * none. A program that must reach the person, such as their terminal for a
 * step (docs/required-actions.md, "A step that runs in your terminal"),
 * opens on the person's display, never on the work mode's.
 * `startOwnDisplay` is its one writer.
 */
export type WorkDisplay = {
  display: string;
  session: { DISPLAY?: string; XAUTHORITY?: string };
};

let workDisplay: WorkDisplay | undefined;

export function setWorkDisplay(display: WorkDisplay | undefined): void {
  workDisplay = display;
}

export function getWorkDisplay(): WorkDisplay | undefined {
  return workDisplay;
}
