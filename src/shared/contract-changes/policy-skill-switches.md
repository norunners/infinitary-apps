Adds three keys to an administrator's policy (`docs/managed-policy.md`): `disablePersonalResources`, `disableClaudePluginSkills` and `disableRepositorySkills`, each in `ManagedPolicy`'s values and effective policy.
A computer that runs work and lists this change says them in `inf:work:policy`; an older one says none, and its effective policy reads them as off, so a task there follows its home's alone.
A placed session's spec gains the optional fields `noClaudePluginSkills` and `noRepositorySkills`.
A home sends `noClaudePluginSkills` only to a computer that lists this change; to an older one under that key it sends no personal resources at all, since an older computer would serve plugin skills.
A home sends no turn under `disableRepositorySkills` to a computer without this change, since an older computer would serve the project's skills: the task waits, open, for that computer's update and carries on once it lists this change.
An older view ignores the new keys and shows no row for them.
A runbook in Settings' list gains the optional field `policyOff`: the policy keeps that personal runbook from being served, and its row says so with no switch; an older view ignores it and shows the runbook's switch, which the home refuses to turn on.
