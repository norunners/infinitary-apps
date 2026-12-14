`inf:working-copy:prepare` takes an optional `workingBranch`: the branch new work on that computer starts from, when the project names one.
A home sends it only to a computer that lists this change, and asks that computer to update before new work in such a project starts there.
A computer without the change never receives the field, and still starts from the default branch its origin names.
`inf:working-copy:revision` takes the same optional `workingBranch`: the review reads the change from where it meets that branch, and the answer's `base` names the ref read.
A computer without the change never receives the field, and the home asks it to update before it reviews work in such a project.
