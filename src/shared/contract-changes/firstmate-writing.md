Adds the `firstmate_writing` event on `inf:event`: the words so far of the first mate's running request in the turn that read the newest message, whole each time, which the reply line draws until `firstmate_reply` replaces them.
It is a streamed event, sent as a `live` frame outside the numbering and never to a phone (`isStreamedEvent`).
A view without the change ignores an event type it does not know, so it shows Working… until the reply as before.
