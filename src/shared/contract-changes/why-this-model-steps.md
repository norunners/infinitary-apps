A task's model reason (`TaskDetail.modelReason`) adds three optional fields: `work`, the kind of work its shape saved; `operation`, true when the work is an operation; and `fell`, why the level asked for could not serve (`empty`, `used-up`, `cannot-serve` or `mixed`).
A task's model choice (`TaskDetail.modelChoice`) adds `outcome` and `levels` on each weighed model, `dropped`, the models that could not take the work, and `unplaced`, how many offered models sit at no level.
An older side reads none of them and draws Why this model from what it had before.
