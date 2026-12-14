A home's allowance snapshot (`inf:quota`, `QuotaSnapshotView`) carries the optional `panelAccountLabel` on each row: what a panel, a card and the published views call the account, its label or, for a Claude account, its place among the Claude accounts ("Account 2"), never its sign-in email.
A panel or card granted `quota.snapshot` is handed `panelAccountLabel` as its `accountLabel` (`panelQuotaSnapshot`), and never the row's `accountLabel`, which for a Claude account is that email.
A view with the change, reading an older home, hands a panel no account name, only the provider's.
A view without the change, reading a home with it, still hands a panel the row's `accountLabel`, as before.
