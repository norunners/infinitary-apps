A computer that runs work says when a crewmate stopped one of its own background jobs by its id.
`inf:work:job-exit` takes a new optional field, `stopped`, whose one value `owner` marks an exit that came from that stop, so the crewmate's wake says it stopped the job itself.
A computer sends the field only to a home that lists this change; an older home hears the same end as an ordinary exit by signal.
