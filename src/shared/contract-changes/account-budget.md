# A spending budget on a pay-per-use account

A view asks the new `inf:accounts:budget` request to save or, with null, remove a spending budget on one of the home's own pay-per-use accounts: US dollars per day, week or month.
An account's view gains an optional `budget` with the amount and period, a quota row an optional `budget` with the amount, period, the period's spend and whether that spend is partial, and Why this model's candidate an optional `budget` of the same shape.
An older view reads none of the new fields and offers no budget; an older home answers the new request as an unknown request, which the view shows as its save failing.
