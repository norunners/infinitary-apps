**{{title}}** · {{>count}}

{{#rules}}* **{{>label}}** ({{>covered}}{{#fixed.length}} · found and fixed {{fixed.length}} {{#fixed.length=1}}bug{{/fixed.length=1}}{{^fixed.length=1}}bugs{{/fixed.length=1}}{{/fixed.length}}{{#alsoCovers.length}} · now also covers {{alsoCovers.length}} {{#alsoCovers.length=1}}bug{{/alsoCovers.length=1}}{{^alsoCovers.length=1}}bugs{{/alsoCovers.length=1}}{{/alsoCovers.length}}): {{rule}}
{{#conditions}}  - {{.}}
{{/conditions}}  - {{#method=proof}}Proved{{/method=proof}}{{^method=proof}}Found{{/method=proof}}: {{>found}}
{{#eachCase}}  - Each case: {{eachCase}}
{{/eachCase}}{{#breaks}}  - Caught a bug added on purpose to test the check: {{.}}
{{/breaks}}{{#breakCheck}}  - The check failed against code broken on purpose to test it: {{breakCheck}}
{{/breakCheck}}{{#fixed}}  - Found in this change and fixed: {{.}}
{{/fixed}}{{#alsoCovers}}  - Now also covers, named first by a review, another test or the brief: {{.}}
{{/alsoCovers}}{{#test}}  - Kept in: {{test}}
{{/test}}{{#method=property}}  - Seed: {{seed}}
{{/method=property}}{{#unknown}}  - **Not checked:** {{.}}
{{/unknown}}{{#unchecked}}  - **Not checked:** {{unchecked}}
{{/unchecked}}{{/rules}}
