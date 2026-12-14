import { Worker } from "node:worker_threads";
import { hostEnv } from "../hostEnv";
import { READ_VOLUME } from "./diskVolumeProbe";
import { DISCOVERY_DONE } from "./diskVolumes";

const port = (
  process as typeof process & {
    parentPort?: {
      once: (event: "message", receive: (message: { data: unknown }) => void) => void;
      postMessage: (message: unknown) => void;
    };
  }
).parentPort;

port?.once("message", ({ data }) => {
  if (!Array.isArray(data) || !data.every((path) => typeof path === "string")) return;
  const worker = new Worker(READ_VOLUME, { eval: true, workerData: data, env: hostEnv() });
  worker.on("message", (answer) => port.postMessage(answer));
  worker.once("exit", () => port.postMessage(DISCOVERY_DONE));
});
