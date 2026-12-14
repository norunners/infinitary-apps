A placed `continuation_ended` event with `interrupted` may carry `unexpected: true`: the computer's last run ended without its stop, a crash, a kill or a power loss, while the work ran.
The home reads every `interrupted` continuation as a cut, as its own quit cuts one, never as a provider's failure, and wakes the crewmate to carry on.
An older computer never sends `unexpected`, and its cut reads as a stop; an older home ignores the field.
