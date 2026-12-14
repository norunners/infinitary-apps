The order `inf:session:steer` gains the optional `first`: the app's own input, such as a crewmate's recovery line after a fold, goes ahead of the steers still queued, as `ModelSession.steerFirst` puts it here.
A computer whose session cannot put input first takes it as an ordinary steer.
The home sends `first` only to a computer that lists this change; an older computer is sent an ordinary steer, as before.
