import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { githubScript, loadYamlFile } from "./helpers/releaseWorkflows";

/**
 * Release run 49087941150, Alpha from main run 183: the ARM64 Linux build's
 * hosted runner could not reach GitHub for about four minutes, and
 * actions/download-artifact failed the alpha with "Failed to ListArtifacts:
 * Unable to make request: ETIMEDOUT", since its client sends a request once
 * when the connection fails. Every catalog fetch of a release is followed by
 * a wait for GitHub's artifact service to answer the job again, then the
 * same fetch once more (docs/testing.md, "GitHub not answering an artifact
 * fetch"; tests/workflow-hygiene.test.ts holds every catalog fetch to it).
 * These run that wait as github-script runs it, against a stand-in for the
 * job's results service.
 */

type Step = { name?: string; with?: { script?: string } };
const linuxPackages = loadYamlFile(".github/workflows/linux-packages.yml") as {
  jobs: { "build-arm64": { steps: Step[] } };
};
const wait = linuxPackages.jobs["build-arm64"].steps.find(
  (step) => step.name === "Wait until GitHub's artifact service answers",
);

/**
 * The job's results service: each answer of `answers` in turn, then the last
 * one again. "drop" ends the connection with no answer, as a runner that
 * lost GitHub sees it; a number is that HTTP status. Once the runner reached
 * GitHub again, the service's own address answers 404.
 */
async function standIn(answers: Array<number | "drop">) {
  const asked: string[] = [];
  const server: Server = createServer((request, response) => {
    asked.push(`${request.method} ${request.url}`);
    const answer = answers[Math.min(asked.length, answers.length) - 1];
    if (answer === "drop") request.socket.destroy();
    else response.writeHead(answer ?? 404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/`,
    asked,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/**
 * The step's script as github-script runs it: `core` is the toolkit's, here
 * keeping each line, and `process.env` is the job's environment, where only
 * an action finds ACTIONS_RESULTS_URL.
 */
async function runWait(env: Record<string, string>) {
  const infos: string[] = [];
  const warnings: { message: string; title?: string }[] = [];
  const core = {
    info: (line: string) => infos.push(line),
    warning: (message: string, properties?: { title?: string }) =>
      warnings.push({ message, title: properties?.title }),
  };
  await githubScript(wait?.with?.script ?? "", ["core", "process"])(core, { env });
  return { infos, warnings };
}

describe("the wait after a failed catalog fetch", () => {
  let service: Awaited<ReturnType<typeof standIn>> | undefined;

  afterEach(async () => {
    await service?.close();
    service = undefined;
  });

  it("asks again after each lost connection or server error and ends once the service answers", async () => {
    service = await standIn(["drop", "drop", 502, 404]);
    const { infos, warnings } = await runWait({
      ACTIONS_RESULTS_URL: service.url,
      // It asks every 15 seconds on a runner.
      ARTIFACT_PAUSE_SECONDS: "0",
    });
    expect(service.asked).toEqual(["GET /", "GET /", "GET /", "GET /"]);
    // Each answer that was none is named in the log, and the wait ends quietly.
    expect(infos).toHaveLength(3);
    expect(infos[2]).toMatch(
      /^GitHub's artifact service answered 502 after \d+s; asking again in 0s$/,
    );
    expect(warnings).toEqual([]);
  });

  it("lets the fetch try once more, with a warning, once its patience is spent", async () => {
    service = await standIn(["drop"]);
    const { warnings } = await runWait({
      ACTIONS_RESULTS_URL: service.url,
      // Ten minutes on a runner.
      ARTIFACT_PATIENCE_SECONDS: "0",
      ARTIFACT_PAUSE_SECONDS: "0",
    });
    expect(service.asked).toEqual(["GET /"]);
    expect(warnings).toEqual([
      {
        message: expect.stringMatching(/^It answered \S+ after 0s; the fetch tries once more\.$/),
        title: "GitHub's artifact service still does not answer",
      },
    ]);
  });
});
