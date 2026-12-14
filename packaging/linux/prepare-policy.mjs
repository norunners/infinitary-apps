import { chmod, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { rootInstallScript } from "../../src/core/update/rootInstall.ts";
import { renderUpdater } from "./render-updater.mjs";

/**
 * Stage the files fpm reads beside the app, independently of the checkout's
 * file mode: the system policy, the packages' command launcher with the
 * version it answers to --version (packaging/linux/launcher/infinitary), and
 * the updater a person may let run with no password with the command that
 * allows it (packaging/linux/updater/). fpm keeps each staged mode and
 * installs every file as root's.
 */
export default async function preparePolicy(context) {
  if (context.electronPlatformName !== "linux") return;
  const root = context.packager.projectDir;
  const policy = "app.infinitary.secrets.approve.policy";
  const staged = join(root, "packaging/generated/linux", policy);
  await mkdir(dirname(staged), { recursive: true });
  await copyFile(join(root, "packaging/linux/polkit", policy), staged);
  await chmod(staged, 0o644);

  const launcher = join(root, "packaging/generated/linux/launcher/infinitary");
  const template = await readFile(join(root, "packaging/linux/launcher/infinitary"), "utf8");
  if (!template.includes("@VERSION@")) throw new Error("the launcher template names no @VERSION@");
  await mkdir(dirname(launcher), { recursive: true });
  await writeFile(launcher, template.replaceAll("@VERSION@", context.packager.appInfo.version));
  await chmod(launcher, 0o755);

  const updaterDir = join(root, "packaging/generated/linux/updater");
  await mkdir(updaterDir, { recursive: true });
  const source = JSON.parse(await readFile(join(root, "packaging/release-source.json"), "utf8"));
  const updater = join(updaterDir, "infinitary-update");
  await writeFile(
    updater,
    renderUpdater(await readFile(join(root, "packaging/linux/updater/infinitary-update"), "utf8"), {
      version: context.packager.appInfo.version,
      downloadBase: source.downloadBase,
      installScript: rootInstallScript({ work: false }),
    }),
  );
  await chmod(updater, 0o755);
  const allow = join(updaterDir, "infinitary-allow-updates");
  await copyFile(join(root, "packaging/linux/updater/infinitary-allow-updates"), allow);
  await chmod(allow, 0o755);
}
