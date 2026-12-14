A project's batch record adds an optional `workflows` list: the workflows its last finished batch reading ran, each by the host's workflow id, the event that started it and its name.
An older side ignores it, and its batches merge without waiting for a missing workflow's run.
