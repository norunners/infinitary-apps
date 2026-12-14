import { dispatchSenders } from "./intakeDispatch.ts";
import { intakeHost, SENDER_CALLS } from "./intakeHost.ts";
import { stoppedSender } from "./intakeStopped.ts";

/**
 * The thank-you send tasks of both intake scenarios (docs/outside-intake.md, "The thank-you send
 * task"), in a run of their own so each sender has the requests it needs within one run's limits.
 */
export const evaluation = {
  name: "intake-thank-you-senders",
  cases: [...dispatchSenders, stoppedSender],
  host: intakeHost,
  toolResultBytes: 24_576,
  builderCalls: SENDER_CALLS,
  wholeAllowances: true,
  // Four senders at their full allowance reserve about 33 million input tokens in the tools arm, whose
  // prompts are the larger; whole allowances raise this ceiling only where those prompts grow past it.
  runInputTokens: 36_000_000,
};
