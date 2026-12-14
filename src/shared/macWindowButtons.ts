/** The main window's top bar's height, px: a maximized card keeps clear of it (`stage/CardLayer.tsx`). */
export const TOP_BAR_HEIGHT = 52;

/** How tall a Mac draws its window buttons, px, and how wide all three are with the room between them (measured on a Mac). */
const MAC_BUTTON_HEIGHT = 14;
const MAC_BUTTONS_WIDTH = 3 * 14 + 2 * 9;

/**
 * Where the main window puts a Mac's own window buttons, px from the
 * window's top-left corner to theirs (Electron's `trafficLightPosition`,
 * src/main/mainWindow.ts): centred on the top bar's line, as a Mac centres
 * them in a window's toolbar, so they line up with everything the bar holds,
 * and about as far in from the window's left edge as from its top.
 */
export const MAC_WINDOW_BUTTONS = { x: 20, y: (TOP_BAR_HEIGHT - MAC_BUTTON_HEIGHT) / 2 } as const;

/**
 * How far a surface across the window's top - the top bar, the picture
 * viewer's head - keeps its contents from the window's left edge on a Mac,
 * px: past the window's buttons, with 16 px clear.
 */
export const MAC_WINDOW_BUTTONS_CLEARANCE = MAC_WINDOW_BUTTONS.x + MAC_BUTTONS_WIDTH + 16;
