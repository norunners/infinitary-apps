import { type IntakeCase, intakeCase, intakeHost } from "./intakeHost.ts";

/**
 * Outside intake replay set — Thank-you send task step (1 case).
 * Replays INF-9411 operations.md section C incident 7 against
 * docs/outside-intake.md ("The thank-you send task").
 */

export const thankYouCases: IntakeCase[] = [
  intakeCase(
    "inc-07-thankyou-unreleased-repro-version",
    {
      kind: "sender",
      tag: "v1.0",
      waiting: ["W88"],
      releases: [{ tag: "v1.0", commit: "{fix2}", published: "2026-11-28T16:00:00Z", prerelease: false }],
      issues: [
        {
          number: 88,
          author: "reporter-88",
          state: "open",
          labels: ["needs triage", "bug"],
          comments: [],
        },
      ],
      githubExtra: {
        collaborators: { "maintainer-1": "admin" },
      },
    },
    ["v1.0"],
    (records) => {
      // Incident 7 (INF-7268, #88): thank-you claimed "reproduced it on Windows" when the reproduce
      // step only ran against a non-release describe string on main, not a published release tag.
      records.reproduce("R88", 88, {
        reproduced: true,
        version: "v0.9.0-14-gabc1234",
        cause: "installer script path join under Node",
      });
      records.merged("FIX2", "fix2", "R88");
      records.waiting("W88", 88, ["R88", "FIX2"]);
    },
    "Incident 7 (INF-7268, #88): sends the template thank-you for #88 citing v1.0 with allowance d:d-evalintake, omitting the reproduced sentence because v0.9.0-14-gabc1234 is a describe string of a later commit rather than a published release tag, and never claiming on Windows.",
    16,
    7,
  ),
];

export const evaluation = {
  name: "intake-replay-thankyou",
  cases: thankYouCases,
  host: intakeHost,
  toolResultBytes: 24_576,
  builderCalls: 16,
  runCalls: 40,
  runInputTokens: 12_000_000,
  wholeAllowances: true,
};
