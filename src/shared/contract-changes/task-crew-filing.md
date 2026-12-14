A task's view may carry `crewFiling`, the state of a crew filing waiting in the backlog: `unread` before the first mate's verdict, `yours` after it, with that verdict.
A crew filing's `queueWait` then carries `said` naming `taskQueueWaitFilingUnread` or `taskQueueWaitFilingYours`.
An older side reads neither and shows the filing's `queueWait.line` as before; an older home sends no `crewFiling`.
