import { describe, expect, it } from "vitest";
import {
  crewProblem,
  isProviderRefusal,
  isRunawayProviderError,
  PLAIN_PROBLEM_FALLBACK,
  plainProblem,
  refusalWords,
  typedFailureOf,
} from "./plainProblem";

describe("isRunawayProviderError", () => {
  it("matches the grok thinking-runaway class and not ordinary faults", () => {
    expect(isRunawayProviderError("Response incomplete: max_time_limit")).toBe(true);
    expect(isRunawayProviderError("Grok grok-4.6: Response incomplete: max_time_limit")).toBe(true);
    expect(isRunawayProviderError("Error Code null: Internal error during token generation")).toBe(
      true,
    );
    expect(isRunawayProviderError("Turn timed out after 8 minutes")).toBe(true);
    expect(isRunawayProviderError("Request timed out after 300 seconds")).toBe(true);
    expect(isRunawayProviderError("Connection error.")).toBe(false);
    expect(isRunawayProviderError("upstream 529")).toBe(false);
  });
});

describe("plainProblem", () => {
  it("says what happened and what to do for each known error shape", () => {
    const cases: Array<[string, string]> = [
      [
        '401: {"message":"Incorrect API key provided","code":"invalid_api_key"}',
        "the provider did not accept your sign-in - sign in again",
      ],
      ["No API key found for openai", "the provider did not accept your sign-in - sign in again"],
      [
        "No signed-in model can serve this turn",
        "the provider did not accept your sign-in - sign in again",
      ],
      [
        "Response incomplete: max_time_limit",
        "the model ran out of time on its answer - try again",
      ],
      [
        "429: You exceeded your current quota, please check your plan",
        "your plan's allowance ran out - it comes back when it resets",
      ],
      ["429 Too Many Requests", "the provider asked to slow down - try again shortly"],
      ["openai (429): rate_limit_exceeded", "the provider asked to slow down - try again shortly"],
      [
        "400: This model's maximum context length is 128000 tokens",
        "the conversation grew too long for the model - try again",
      ],
      ["Connection error.", "could not reach the provider - try again"],
      [
        "request to https://api.x.ai failed: getaddrinfo ENOTFOUND api.x.ai",
        "could not reach the provider - try again",
      ],
      ["upstream 529", "the provider had a problem on its side - try again"],
      ['503: {"error":"overloaded"}', "the provider had a problem on its side - try again"],
      ["spawn claude ENOENT", "something it needed is missing on this computer"],
      ["AbortError: This operation was aborted", "it was stopped before it finished"],
    ];
    for (const [raw, line] of cases) expect(plainProblem(raw), raw).toBe(line);
  });

  it("says what a git or GitHub failure means, keyed on the words git and gh print", () => {
    const signIn = "the project's host did not accept the sign-in on this computer";
    const missing = "the project could not be found where it lives";
    const conflicts =
      "it conflicts with newer work in the project - its crewmate needs to bring it up to date";
    const unreachable = "could not reach the project's host - try again";
    const cases: Array<[string, string]> = [
      [
        "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
        signIn,
      ],
      [
        "remote: Invalid username or token.\nfatal: Authentication failed for 'https://github.com/o/r.git/'",
        signIn,
      ],
      [
        "git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.",
        signIn,
      ],
      ["To get started with GitHub CLI, please run:  gh auth login", signIn],
      ["HTTP 401: Bad credentials (https://api.github.com/graphql)", signIn],
      [
        "remote: Repository not found.\nfatal: repository 'https://github.com/o/r.git/' not found",
        missing,
      ],
      ["GraphQL: Could not resolve to a Repository with the name 'o/r'. (repository)", missing],
      [
        "fatal: unable to access 'https://github.com/o/r.git/': Could not resolve host: github.com",
        unreachable,
      ],
      [
        "fatal: unable to access 'https://github.com/o/r.git/': Failed to connect to github.com port 443 after 3 ms",
        unreachable,
      ],
      [
        "error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com",
        unreachable,
      ],
      ["spawn gh ENOENT", "something it needed is missing on this computer"],
      // The app's own sign-in and the REST forge's words (git integration PR 1.2).
      [
        "Not signed in to GitHub (github.com)",
        "the app is not signed in where the project lives - sign in under Settings, Projects, or keep the project on this computer",
      ],
      [
        "GitHub answered 401 to PUT /repos/o/r/pulls/7/merge: Bad credentials",
        "the project's host did not accept the sign-in on this computer - sign in again under Settings, Projects",
      ],
      [
        "GitHub answered 403 to POST /repos/o/r/pulls: Resource not accessible by integration",
        "the project's host did not allow it - ask the project's owner for access",
      ],
      ["GitHub answered 404 to GET /repos/o/r", missing],
      [
        "GitHub answered 405 to PUT /repos/kunchenguid/firstmate-3000/pulls/335/merge: Pull Request has merge conflicts",
        conflicts,
      ],
      [
        "GitHub answered 405 to PUT /repos/o/r/pulls/7/merge: Pull Request is not mergeable",
        conflicts,
      ],
      [
        "GitHub answered 409 to PUT /repos/o/r/pulls/7/merge: Pull Request has merge conflicts",
        conflicts,
      ],
      // The same refusal as the outcome of a merge GitHub ran in the background.
      ["GitHub did not merge #7: Pull Request has merge conflicts", conflicts],
      [
        "GitHub answered 405 to PUT /repos/o/r/pulls/7/merge-async: Pull Request is not mergeable",
        conflicts,
      ],
      // A 409 for a moved head is not a conflict.
      [
        "GitHub answered 409 to PUT /repos/o/r/pulls/7/merge: Head branch was modified. Review and try the merge again.",
        PLAIN_PROBLEM_FALLBACK,
      ],
      [
        "GitHub did not merge #7: Head branch was modified. Review and try the merge again.",
        PLAIN_PROBLEM_FALLBACK,
      ],
      ["GitHub answered 503 to GET /repos/o/r/pulls", unreachable],
      ["could not reach GitHub: fetch failed", unreachable],
      [
        "GitLab answered 403 to POST /projects/g%2Fs%2Fapp/merge_requests: 403 Forbidden",
        "the project's host did not allow it - ask the project's owner for access",
      ],
      ["gitlab.example.com answered 404 to GET /projects/g%2Fapp", missing],
      [
        "GitLab answered 422 to PUT /projects/g%2Fapp/merge_requests/4/merge: Branch cannot be merged",
        conflicts,
      ],
      [
        "gitlab.example.com answered 406 to PUT /projects/g%2Fapp/merge_requests/4/merge: Branch cannot be merged",
        conflicts,
      ],
      // A 409 for a moved head is not a conflict on GitLab either.
      [
        "GitLab answered 409 to PUT /projects/g%2Fapp/merge_requests/4/merge: SHA does not match HEAD of source branch",
        PLAIN_PROBLEM_FALLBACK,
      ],
      ["gitlab.example.com answered 502 to GET /projects/g%2Fapp/pipelines", unreachable],
      ["could not reach gitlab.example.com: fetch failed", unreachable],
      [
        "The repository has uncommitted changes; commit or stash them first.",
        "your project has edits that are not committed yet - commit or set them aside first",
      ],
      [
        "The repository is on a detached HEAD; check out a branch first.",
        "your project is not on a named branch - switch to one first",
      ],
      [
        "Merging fm/task-1 into main hit a conflict; resolve it manually. CONFLICT (content)",
        "could not bring it up to date - the work and your project changed the same place",
      ],
      [
        "main is checked out at /work/video-script; switch that folder to another branch first.",
        "the branch it merges into is open in another folder - switch that folder to another branch first",
      ],
    ];
    for (const [raw, line] of cases) expect(plainProblem(raw), raw).toBe(line);
  });

  it("never reads a provider's own failure as the project's host", () => {
    expect(plainProblem('Authentication failed for "openai"')).toBe(
      "the provider did not accept your sign-in - sign in again",
    );
    expect(plainProblem("request to https://api.x.ai failed: getaddrinfo ENOTFOUND api.x.ai")).toBe(
      "could not reach the provider - try again",
    );
  });

  it("falls back to a plain line instead of passing unknown text through", () => {
    expect(plainProblem("TypeError: Cannot read properties of undefined (reading 'x')")).toBe(
      PLAIN_PROBLEM_FALLBACK,
    );
    expect(plainProblem("boom")).toBe(PLAIN_PROBLEM_FALLBACK);
    expect(plainProblem("")).toBe(PLAIN_PROBLEM_FALLBACK);
    expect(plainProblem(undefined)).toBe(PLAIN_PROBLEM_FALLBACK);
  });

  it("never reads a status number out of prose as a provider fault", () => {
    expect(plainProblem("the file has 500 lines and 429 of them are blank")).toBe(
      PLAIN_PROBLEM_FALLBACK,
    );
  });
});

describe("plainProblem for a typed failure", () => {
  const SIGN_IN = "the provider did not accept your sign-in - sign in again";
  const ALLOWANCE = "your plan's allowance ran out - it comes back when it resets";

  it("reads the cut-off class, never the words beside it", () => {
    // The words Claude's client really writes for each class.
    expect(
      plainProblem("Not logged in · Please run /login", { cutOff: { class: "signed_out" } }),
    ).toBe(SIGN_IN);
    expect(
      plainProblem("You've hit your limit · resets 3pm", {
        cutOff: { class: "no_headroom", resetsAt: 1 },
      }),
    ).toBe(ALLOWANCE);
    // A refusal has no sentence of its own yet: the plain fallback.
    expect(plainProblem("Credit balance is too low", { cutOff: { class: "refused" } })).toBe(
      PLAIN_PROBLEM_FALLBACK,
    );
  });

  it("never reads a sign-in, an allowance or a slow-down out of a typed failure's words", () => {
    expect(plainProblem("API Error: 401 Unauthorized", {})).toBe(PLAIN_PROBLEM_FALLBACK);
    expect(plainProblem("Server is temporarily limiting requests (not your usage limit)", {})).toBe(
      PLAIN_PROBLEM_FALLBACK,
    );
    expect(plainProblem("API Error: 429 rate_limit_error", {})).toBe(PLAIN_PROBLEM_FALLBACK);
    // The same words from a prose backend still read as they always did.
    expect(plainProblem("API Error: 401 Unauthorized")).toBe(SIGN_IN);
    // Rules that name no class still apply to a typed failure.
    expect(plainProblem("API Error: 529 overloaded", {})).toBe(
      "the provider had a problem on its side - try again",
    );
  });

  it("reads back what a timeline event recorded", () => {
    expect(typedFailureOf({ error: "x", fatal: false })).toBeUndefined();
    expect(typedFailureOf(null)).toBeUndefined();
    expect(typedFailureOf({ error: "x", failureSignals: "typed" })).toEqual({});
    expect(
      typedFailureOf({
        error: "x",
        failureSignals: "typed",
        cutOff: { class: "no_headroom", resetsAt: 5 },
      }),
    ).toEqual({ cutOff: { class: "no_headroom", resetsAt: 5 } });
    // A class this build does not know is no class, never a guess.
    expect(
      typedFailureOf({ error: "x", failureSignals: "typed", cutOff: { class: "gone" } }),
    ).toEqual({});
  });

  // A refusal for usage credits while the plan has room holds only the
  // refused model, so its line never says the plan ran out (docs/quota.md,
  // "A hold on one model").
  it("says a model held for usage credits needs extra usage, never that the plan ran out", () => {
    // The event the real Claude client's credits refusal records.
    const typed = typedFailureOf({
      error: "You're out of usage credits. Switch to another model to continue.",
      failureSignals: "typed",
      cutOff: { class: "no_headroom", resetsAt: 1795939447000, model: "claude-fable-5-2" },
    });
    expect(
      plainProblem("You're out of usage credits. Switch to another model to continue.", typed),
    ).toBe(
      "this model needs extra usage, and it is used up - it goes on once extra usage has room again or the plan resets",
    );
  });
});

// INF-3714: a crewmate's request the provider refused (its 400) reads as that,
// and three identical ones make the task stuck. The review of that change
// found the Claude client's words missed and the line reaching failures that
// are not a crewmate's.
describe("a crewmate's refused request", () => {
  /** The Claude client's result text for a 400, as its turn failure carries it. */
  const claudeRefusal = (requestId: string) =>
    `API Error: 400 {"type":"error","error":{"type":"invalid_request_error","message":"messages.3: tool_use ids must be unique"},"request_id":"${requestId}"}`;

  it("reads Pi's and the Claude client's 400 as the provider refusing the crewmate's request", () => {
    for (const words of [
      '{"detail":"Bad Request"}',
      "400 status code (no body)",
      claudeRefusal("req_011CVabc"),
    ]) {
      expect(crewProblem(words)).toBe("the provider refused the crewmate's request");
      expect(isProviderRefusal(words)).toBe(true);
    }
    expect(isProviderRefusal("upstream 529 overloaded")).toBe(false);
    expect(isProviderRefusal("401 Unauthorized")).toBe(false);
  });

  it("leaves the first mate's own failure and a forge's answer to the plain fallback", () => {
    // feed.ts and firstmateAgent.ts read the first mate's failure, and
    // settleService.ts and taskClose.ts a forge's answer, through plainProblem.
    expect(plainProblem('{"detail":"Bad Request"}')).toBe(PLAIN_PROBLEM_FALLBACK);
    expect(plainProblem("400 Bad request - Merge request is not mergeable")).toBe(
      PLAIN_PROBLEM_FALLBACK,
    );
  });

  it("says a crewmate's full conversation goes on in a new one, and leaves the first mate's own line as it was", () => {
    // A user report: a crewmate's fresh conversation overflowed too, and the
    // stall card told the captain to try again in the full one. The first
    // mate keeps its full conversation after a second overflow
    // (docs/firstmate-runaway-hardening.md, "Conversation length").
    const overflow = "This request exceeds the context window. Shorten it before trying again.";
    expect(crewProblem(overflow)).toBe(
      "the conversation grew too long for the model - it goes on in a new conversation",
    );
    expect(plainProblem(overflow)).toBe("the conversation grew too long for the model - try again");
  });

  // Issue #703: the Codex client's answer that the model is not available to
  // the account has no 400 in its words, so it read as an outage and the
  // retry asked again every 15 minutes for hours.
  it("reads a provider saying the model is not available to the account as a refusal, by its 4xx or its words", () => {
    for (const words of [
      // Pi's Codex client throws the body's message without its status.
      "The 'gpt-5.5' model is not supported when using Codex with a ChatGPT account.",
      // The OpenAI SDK's 404, as Pi's message leads with it.
      "404 The model `gpt-6` does not exist or you do not have access to it.",
      // Anthropic's 404 through Pi, and through the Claude client.
      '404 {"type":"error","error":{"type":"not_found_error","message":"model: claude-opus-9"}}',
      'API Error: 404 {"type":"error","error":{"type":"not_found_error","message":"model: claude-opus-9"}}',
      // Gemini's body names its code.
      '{"error":{"code":404,"message":"models/gemini-9-pro is not found for API version v1beta, or is not supported for generateContent.","status":"NOT_FOUND"}}',
      "You do not have access to the model with the specified model ID.",
    ]) {
      expect(crewProblem(words)).toBe("the provider refused the crewmate's request");
      expect(isProviderRefusal(words)).toBe(true);
    }
    // Statuses with a way back of their own keep it.
    expect(isProviderRefusal("408 Request Timeout")).toBe(false);
    expect(isProviderRefusal("429 Too Many Requests")).toBe(false);
    expect(isProviderRefusal("403 Forbidden")).toBe(false);
    expect(isProviderRefusal("fetch failed")).toBe(false);
  });

  it("reads a request too big for the provider's connection as the context limit, never an outage", () => {
    const tooBig = "WebSocket closed 1009 message too big";
    expect(isProviderRefusal(tooBig)).toBe(false);
    expect(crewProblem(tooBig)).toBe(
      "the conversation grew too long for the model - it goes on in a new conversation",
    );
    expect(plainProblem(tooBig)).toBe("the conversation grew too long for the model - try again");
  });

  it("compares the same refusal's words without its per-response request id", () => {
    expect(refusalWords(claudeRefusal("req_011CVabc"))).toBe(
      refusalWords(claudeRefusal("req_011CVxyz")),
    );
    expect(refusalWords('{"detail":"Bad Request"}')).toBe('{"detail":"Bad Request"}');
  });
});
