import { execFileSync } from "node:child_process";
import { expect } from "@playwright/test";

/**
 * A workspace's save points as a journey reads them (docs/testing.md, the
 * e2e assertion contract): how many there are, what the newest touched and
 * carries, and whether anything is left unsaved. The exact subject the host
 * writes is checked at its owner; journeys check the actual committed paths and report.
 */

const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" });

export function savePointCount(dir: string): number {
  return Number(git(dir, "rev-list", "--count", "HEAD").trim());
}

export type SavePoint = { subject: string; message: string; paths: string[] };

export function newestSavePoint(dir: string): SavePoint {
  return {
    subject: git(dir, "log", "-1", "--format=%s").trim(),
    message: git(dir, "log", "-1", "--format=%B"),
    paths: git(dir, "show", "--name-only", "--format=", "HEAD").split("\n").filter(Boolean),
  };
}

export function workspaceClean(dir: string): boolean {
  return git(dir, "status", "--porcelain") === "";
}

/**
 * Exactly one new save point since `before`, named so the host's guard
 * takes it, with nothing left unsaved: returned so the journey can check
 * that what it asked for is what was saved.
 */
export async function oneNewSavePoint(dir: string, before: number): Promise<SavePoint> {
  await expect.poll(() => savePointCount(dir), { timeout: 30_000 }).toBe(before + 1);
  const saved = newestSavePoint(dir);
  expect(saved.subject).toBe(saved.message.split("\n")[0]);
  expect(workspaceClean(dir)).toBe(true);
  return saved;
}
