A secret's history item may carry the new optional field `counted`: the item stands for several uses an app sign-in made on one day (docs/secrets.md, "History"), with how many, when the first was asked, and how many ended each way, while `requestedAt` and `state` are the newest one's.
A view without this change reads such an item as one use, the newest of those it counts.
