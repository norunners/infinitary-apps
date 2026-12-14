A custom connection's checked model may carry `settingsRefused: true`: its check's first request was refused with a 4xx, and the same request without the line's reasoning and cache fields was answered, so the server refuses the settings the line's profile sends.
The form tells that refusal at the line's Reasoning field, naming the profile, with one press to Find when checking.
An older side ignores the field, and a form reading a model without it tells the refusal above Save, as before.
