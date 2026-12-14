// Builds packaging/build/linux-icons/, the Linux packages' icon set, from
// packaging/build/icon.png: one NxN.png for each size, resized with macOS's
// sips (macOS only). Given a folder of NxN.png files, electron-builder installs
// each as /usr/share/icons/hicolor/NxN/apps/infinitary.png; given one PNG, it
// installs that PNG at its own size alone.
// A desktop finds the menu entry's icon only in a folder its hicolor theme's
// index.theme lists, and the 1024px picture alone sat in 1024x1024, which no
// hicolor index lists, so launchers drew a generic icon instead (issue #1169).
// render-app-icon.mjs runs this after it renders the png; to rebuild the set
// alone:
//   node scripts/render-app-linux-icons.mjs
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pngPath = join(root, "packaging", "build", "icon.png");
const setPath = join(root, "packaging", "build", "linux-icons");

// Every application size hicolor-icon-theme 0.17 (Ubuntu 24.04) and 0.18
// (Debian 13, Ubuntu 26.04) list, so each size a desktop asks for is drawn
// from a picture made for it rather than scaled from another.
const SIZES = [16, 22, 24, 32, 36, 48, 64, 72, 96, 128, 192, 256, 512];

export function renderAppLinuxIcons() {
  // Start empty, so a size dropped from the list leaves no picture behind.
  rmSync(setPath, { recursive: true, force: true });
  mkdirSync(setPath, { recursive: true });
  for (const size of SIZES) {
    const out = join(setPath, `${size}x${size}.png`);
    execFileSync("sips", ["-z", String(size), String(size), pngPath, "--out", out], { stdio: "ignore" });
  }
  console.log(`wrote ${setPath} (${SIZES.join(", ")})`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) renderAppLinuxIcons();
