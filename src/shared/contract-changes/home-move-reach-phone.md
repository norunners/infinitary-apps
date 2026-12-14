A phone whose hello lists this change answers your devices' check before a move (`home-move-reach-devices`): the home asks it `inf:devices:reach` by `inf:view:ask`, as it asks a window, and the phone answers by `inf:view:answer`.
The phone dials every address at once with TLS 1.3, pinned to the pin the ask carries, for 5 seconds each, and answers each address, with `why` (`no-answer`, `refused` or `other-key`) where that key did not answer.
A phone that does not list it is never asked and reads as not checked on the Ready list, as before.
