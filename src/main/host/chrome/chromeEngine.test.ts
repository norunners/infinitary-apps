import { describe, expect, it } from "vitest";
import { chromeArguments, chromeMajor, chromeTooOld } from "./chromeEngine";

describe("installed browser compatibility", () => {
  it("reads the version from either Chromium product response", () => {
    expect(chromeMajor("Chrome/157.0.8103.51")).toBe(157);
    expect(chromeMajor("Edg/157.0.4341.60")).toBe(157);
    expect(chromeMajor("unknown")).toBeUndefined();
  });

  // Outside issue #550: on a Mac, Chrome 155 and older draw nothing in a window created
  // minimized, as every task browser's is, so its page never reaches a picture; 156 draws it.
  it("refuses a Mac's Chrome or Edge older than 156", () => {
    expect(chromeTooOld("Chrome/140.0.7339.185", "darwin")).toBe(true);
    expect(chromeTooOld("Chrome/155.0.8059.84", "darwin")).toBe(true);
    expect(chromeTooOld("Edg/140.0.3485.54", "darwin")).toBe(true);
    expect(chromeTooOld("Chrome/156.0.8078.80", "darwin")).toBe(false);
    expect(chromeTooOld("Edg/157.0.4341.60", "darwin")).toBe(false);
  });

  it("keeps driving Chrome 135 and newer on Linux and Windows", () => {
    for (const platform of ["linux", "win32"] as const) {
      expect(chromeTooOld("Chrome/140.0.7339.185", platform)).toBe(false);
      expect(chromeTooOld("Chrome/135.0.7049.42", platform)).toBe(false);
      expect(chromeTooOld("Chrome/134.0.6998.165", platform)).toBe(true);
    }
  });

  it("starts Edge with a private pipe and a guarded, isolated profile", () => {
    const args = chromeArguments(
      "/scratch/task-browser-edge-kept",
      "darwin",
      "127.0.0.1:8123",
      "edge",
    );
    expect(args).toEqual(
      expect.arrayContaining([
        "--remote-debugging-pipe",
        "--user-data-dir=/scratch/task-browser-edge-kept",
        "--proxy-server=127.0.0.1:8123",
        "--proxy-bypass-list=<-loopback>",
      ]),
    );
  });
});
