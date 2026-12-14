import { fileURLToPath } from "node:url";

/**
 * The sample policy files the docs site serves for administrators
 * (docs/managed-policy.md, "Samples"), laid out as a policy folder:
 * `managed-policy.json` and its `managed-policy.d/` beside the Mac profile
 * and the Windows templates.
 */
export const SAMPLES = fileURLToPath(new URL("../../docs-site/public/policy/", import.meta.url));

/** The switches every sample sets, as the docs site's guide shows them. */
export const SAMPLE_SWITCHES = {
  disableBrowser: true,
  disableRemoteAccess: true,
  requireLocalApproval: true,
  disableDiagnostics: true,
  disableUsageConnection: true,
};

/** The kinds of remote access the samples' list allows (`remote-access.json`, the Windows list policy). */
export const SAMPLE_REMOTE_KINDS = ["phones", "work-computers"];

/**
 * The approval keys every sample sets, as the guide's "Approval modes and
 * automatic review" shows them: Full access left out, and one example rule
 * in each review list.
 */
export const SAMPLE_APPROVAL = {
  allowedApprovalModes: ["auto", "ask"],
  autoReview: {
    environment: [
      "Source control for this organization is github.com/example-org; its repositories are trusted.",
    ],
    allow: ["Installing packages from the public npm and PyPI registries."],
    soft_deny: [
      "Changing cloud infrastructure, such as running terraform apply or deleting a storage bucket.",
    ],
    hard_deny: [
      "Uploading files from a working copy to a file-sharing site or a personal cloud drive.",
    ],
  },
};

/** Every value the samples set, as a source reads them. */
export const SAMPLE_VALUES = { ...SAMPLE_SWITCHES, ...SAMPLE_APPROVAL };

/**
 * The organization's hooks the samples offer apart from the rest (the Mac
 * profile's note, `managed-policy.d/hooks.json`), as the guide's "Run your
 * organization's hooks" shows them: one hook before every shell command,
 * running a program the administrator installs, and only the
 * organization's hooks kept.
 */
export const SAMPLE_HOOKS = {
  hooks: {
    PreToolUse: [
      {
        matcher: "Bash",
        hooks: [{ type: "command", command: "/opt/example-org/bin/command-guard", timeout: 30 }],
      },
    ],
  },
  allowManagedHooksOnly: true,
};

/** The same hook as the Windows template's example names it, under Program Files. */
export const SAMPLE_WINDOWS_HOOKS = {
  PreToolUse: [
    {
      matcher: "Bash",
      hooks: [
        {
          type: "command",
          command: '"C:\\Program Files\\ExampleOrg\\command-guard.exe"',
          timeout: 30,
        },
      ],
    },
  ],
};

/**
 * The placeholder policy address the samples name. Its key is an Ed25519
 * public key whose private key was thrown away, so a sample deployed
 * unchanged applies no copy and fails closed.
 */
export const SAMPLE_SIGNING_KEY = "MCowBQYDK2VwAyEA+vpUobFW79V6TujW69DAlIu1UCCpmFq+V35Huy9OOGA=";
export const SAMPLE_ADDRESS = {
  address: "https://policy.example.com/infinitary/policy.json",
  refreshMinutes: 60,
};
