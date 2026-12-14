# The spent-start card retires itself and takes the captain's words

The captain called a stale spent-start card a confusing bug: its decline, Leave them, could read as refusing the Claude account they had just asked for, and the card stayed up after its tasks had started on that account.
They chose that the card retires itself, that the decline becomes Wait for the spent provider, which the first mate follows at the reset, and that the first mate can answer the card from their words, as it does the cost-limit card.

The first mate gains one asked action, `spent-start`, read with `app_state spent-start`: computer, level and a model with room there, or `wait`.
The app runs the card's own answer and takes the card down as answered; a model with no room or a computer and level with no card up is refused.
Its catalog line is the rule's one home; `close_card` on the card still refuses, now naming that action.

The `spent-start` wake changes:

- The first telling says the card offers to wait for the provider, that it goes by itself once the tasks start or the allowance is back, and that the captain's words pass through `app_change spent-start`.
- `reset` is now also sent after Wait, and with `back` when a reading shows room before the predicted reset; with `waited` it tells the first mate to start every task still waiting.
- `left` now says the captain chose Wait for the provider and that the app tells the first mate when the allowance is back.

No fixed prompt sentence is removed or altered; the fixed context grows by the one catalog line, about 110 tokens.
