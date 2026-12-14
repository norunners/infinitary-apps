import { startAppImageAfterExit } from "../src/main/appImageRestart.ts";

// The check's driver, run inside the old AppImage as the installed app runs.
// It starts the replaced file through the production helper with this
// process's own environment, then exits, so the helper's wait sees it end.
const target = process.argv[2];
if (!target) {
  console.error("usage: check-appimage-relaunch.ts <AppImage>");
  process.exit(2);
}

startAppImageAfterExit({ target, args: [], pid: process.pid, env: process.env });
process.exit(0);
