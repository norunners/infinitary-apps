/**
 * A thread's function that reads the volume holding one path: its reading,
 * null for a path that is not there, or undefined where it cannot tell.
 */
const READ_ONE = `
  const { realpathSync, statSync, statfsSync } = require("node:fs");
  const { dirname } = require("node:path");
  const { createHash } = require("node:crypto");
  const read = (path) => { try {
    const meta = statSync(path, { bigint: true });
    const fs = statfsSync(path, { bigint: true });
    const root = (entry) => [entry.dev, entry.ino, entry.birthtimeNs].join(":");
    let mountPath = realpathSync(path);
    let mount = meta;
    for (let parent = dirname(mountPath); parent !== mountPath; parent = dirname(mountPath)) {
      const entry = statSync(parent, { bigint: true });
      if (entry.dev !== meta.dev) break;
      mountPath = parent;
      mount = entry;
    }
    const current = statSync(path, { bigint: true });
    const currentMount = statSync(mountPath, { bigint: true });
    const freeBytes = Number(fs.bavail * fs.bsize);
    const totalBytes = Number(fs.blocks * fs.bsize);
    const stable = root(meta) === root(current) && root(mount) === root(currentMount);
    return stable && Number.isSafeInteger(freeBytes) && Number.isSafeInteger(totalBytes) &&
      freeBytes >= 0 && totalBytes > 0 && freeBytes <= totalBytes ? {
        device: meta.dev, freeBytes, totalBytes,
        mountIdentity: createHash("sha256").update(JSON.stringify([mountPath, root(mount), fs.type.toString()])).digest("hex"),
        volumeIdentity: createHash("sha256").update(root(current)).digest("hex"),
      } : undefined;
  } catch (error) {
    return error.code === "ENOENT" ? null : undefined;
  } };
`;

/** A thread that reads the path or list of paths it is started with, then ends. */
export const READ_VOLUME = `${READ_ONE}
  const { parentPort, workerData } = require("node:worker_threads");
  // A list answers path by path, so a path that blocks leaves the answers before it delivered.
  if (Array.isArray(workerData)) for (const path of workerData) parentPort.postMessage([path, read(path)]);
  else parentPort.postMessage(read(workerData));
`;

/** A thread kept between readings: each path sent to it is answered with its volume's reading, in order. */
export const READ_VOLUMES = `${READ_ONE}
  const { parentPort } = require("node:worker_threads");
  parentPort.on("message", (path) => parentPort.postMessage(read(path)));
`;
