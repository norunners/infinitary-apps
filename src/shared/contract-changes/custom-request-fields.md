Adds the optional `requestFields` field to a custom connection's models: `maxTokensField`, `samplingParams` and `samplingParamsByThinkingLevel`, the Pi request settings a connection file keeps.
An older side sends none of them and drops them when it reads a model, so a model that carries them is checked again before it is used there.
