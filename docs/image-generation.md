# Image generation

A crewmate makes a picture its work needs, such as an icon, a sprite or an illustration, with its `generate_image` tool: OpenAI's image model through the person's Codex plan, or xAI's Grok Imagine through their Grok subscription, counted on that plan's allowance.
The Image generation list in Settings > Intelligence, after Web search, names where a crewmate may make pictures, each with a switch.

## The list

- **Codex**: the person's Codex plan, counted on its allowance; prompts and pictures go to OpenAI.
  Shown only while a Codex account that is on and whose plan is not Free is connected, here or on a computer that runs work.
- **Grok**: the person's Grok subscription, counted on its allowance; prompts and pictures go to xAI.
  Shown only while a Grok subscription sign-in that is on is connected, here or on a computer that runs work; a Grok API key, which xAI bills per picture in dollars, never shows it or makes pictures.

Each row starts on.
`SettingsStore` is the one writer of the choice (`getImageGeneration`, `setImageGenerationRow`) under the key `image-generation`, which keeps only a row the person switched; a row never switched is on, and a row a newer build added is kept as it is.
The renderer reads and writes it through `inf:settings:image-generation:get` and `inf:settings:image-generation:set` (`src/shared/channels/settings.ts`), and the list is drawn by `ImageGenerationSection.tsx`, read again whenever the accounts or allowance readings here or on a computer that runs work change.
The rows shown and their switches are one function, `imageGenerationView` (`src/shared/imageGeneration.ts`); with no row the list takes no room.
Each row is a Settings row with a switch, so Tab reaches it and Space turns it on or off.
A view from before the `grok-pictures` change (`src/shared/contract-changes/grok-pictures.md`) reads the row ids as a closed set, so it gets the list without the Grok row (`grokPicturesFor`, `src/core/connection/grokPicturesCompatibility.ts`).

The phone shows no Image generation list: turning it on or off stays on the computer (`docs/ios.md`).

## Which crewmate is served the tool

A crewmate session is served `generate_image`, and one line saying it may make pictures with it (`CREWMATE_PICTURES_LINE`, `src/core/orchestrator/crewSession.ts`), when it opens and all of these hold (`crewImages`, `src/core/orchestrator/crewImages.ts`):

- the computer the crewmate runs on has an account whose row's switch is on, that is on and that no refusal for its plan marked: a Codex account whose plan is not Free, or a Grok subscription (`imageAccountServes`, `src/shared/imageGeneration.ts`);
- the crewmate is not an unsafe data reader, which writes no file;
- on a computer that runs work, that computer's hello lists the `image-generation` change (`src/shared/contract-changes/image-generation.md`), and its Grok subscriptions count only when its hello also lists `grok-pictures`, so an older computer is never served Grok pictures.

The home reads each computer's accounts and allowance the same way, through the computer port's `signIns` side (`ComputerPort.atMachine`, `src/core/computers/computers.ts`): its own as they stand, another computer's as it last said them.
OpenAI's Free plans make no pictures; the Codex usage reading names them `free` or `free_workspace` (`isFreePlan`).
A plan not yet read is not called Free, and the provider's own refusal then stops the call.
A request refused for the account's plan marks that account (`PlanRefusals`, `src/core/image/imageService.ts`) until its plan reading changes, for as long as the app runs; the computer whose account it is keeps the mark and tries that account no more meanwhile.
Here the mark also stops serving the tool and showing the row for that account. xAI's 403 on a picture request is its refusal for the plan, and marks a Grok subscription the same way, but a Grok reading names no plan, so that mark lasts until the app restarts and hides the Grok row and the tool for that account until then.
On a computer that runs work the home decides serving and the row from that computer's own readings, which carry no marks, so a marked account there keeps the tool, its line and the row, and each call there answers with the plan words and sends nothing.
After an app restart the marks are gone, so one more request per marked account goes out before its refusal marks it again.

The allowance is read at each call, not when the session opens (`imageAccountDraws`): a Codex account may make a picture only while its allowance is left or it keeps going on credits (`answersOnCredits`); a Grok subscription only while the Grok meter's shared credits window (`GROK_CREDITS_WINDOW`, `src/core/quota/providers/grok.ts`) was read with credits left.
Past that pool xAI draws the account's prepaid credit, so a Grok subscription with no meter reading makes no picture.

## One call

`generateImage` (`src/core/image/imageService.ts`) runs a call on the crewmate's own computer and never throws:

1. It refuses before anything is sent: an empty prompt, more than 5 reference pictures, a path that is not a new `.png`, `.jpg` or `.jpeg` file inside the working copy or task folder, a transparent background on a JPEG path, a reference that is not a whole PNG, JPEG or WebP picture inside those folders (`readPicture`, `src/core/pictureFormat.ts`), or references larger than 50 MB together, OpenAI's bound on one request's input (`src/core/image/pictureFiles.ts`).
   A path is resolved through its real folders, so a link never leads out.
2. It orders the accounts that may draw (`imageAccountsToTry`): the crewmate's own Codex account or Grok subscription first when it has one, then Codex accounts with allowance left, then Codex accounts on credits, then Grok subscriptions. xAI answers only JPEG pictures and has no transparent background, so a `.png` path or a transparent background goes to Codex alone (`imageRowMakes`).
   With none it names why for each row in fixed words: the switch is off, the picture needs Codex, the plan is Free or was refused, the Grok meter was not read, or the allowance is spent; with every switch off, or no account on, it says that alone.
   A home that cannot be asked for the switches has words of its own, and nothing is sent.
3. Before each later account it reads the switches and that account again, so a switch turned off or an allowance spent meanwhile stops it.
4. On a Codex account it runs one picture session (`runCodexImage`, `src/core/pi/codexImage.ts`), on the cheapest Codex model work may use, at low thinking; on a Grok subscription it sends one request (`runGrokImage`, below).
5. A Codex account with no Codex model in use or no picture session to open is passed over without a request; "no Codex model is in use" stands only when no other account drew.
   Of the requests sent, only a limit passes the call to the next account; any other failure is the picture's own, and the crewmate reads fixed words for it, never the provider's.

The picture is checked to be a whole picture in the path's format and written as a new file that never replaces one (`writeNewFile`), and the answer names the service that made it and gives the path, the size, whether it has transparent pixels, and the picture itself for the crewmate to look at.
To change it, the crewmate calls again with it as a reference and a new path.

## The picture session

`runCodexImage` opens a one-turn Pi session with no tools of its own, from the drive's root so no path of a working copy leaves with it, told only `IMAGE_INSTRUCTION`; its one prompt is the crewmate's prompt, with the reference pictures attached.
The session, its runtime proxy and its run are the ones Codex web search uses (`src/core/pi/hostedToolSession.ts`); the proxy rewrites each request body (`imagePayload`): the hosted `image_generation` tool as its one tool, with model `gpt-image-2`, `output_format` `png` or `jpeg` as the path names and the asked background and size, which the backend may answer with another size; `tool_choice` `required`; and `store` false, so nothing is kept with the provider.
Pi drops hosted-tool items from the assistant message, so the proxy reads the provider's own stream events (`ImageCapture`): the picture is the base64 `result` of the finished `image_generation_call` item.
An error in the stream is read by its code only: a moderation refusal, a limit, an unsupported request or a plan without image generation each have fixed words.
A call takes at most 5 minutes (`IMAGE_TIMEOUT_MS`).

Only the prompt and the reference pictures leave the computer, to OpenAI.

## The Grok request

`runGrokImage` (`src/core/image/grokImage.ts`) sends one request to xAI's images API, `https://api.x.ai/v1/images/generations`, or `images/edits` with the reference pictures as `data:` addresses, with the account's own subscription sign-in as Pi resolves it, the one the Grok meter reads with.
Its body (`grokImageBody`) asks for `grok-imagine-image-2.0` at `quality` `low` and `resolution` `1k`, one `b64_json` picture, and the size as an aspect ratio: `1:1`, `3:2` or `2:3`, and none for `auto`, which lets the model choose. xAI answers a JPEG; it has no PNG setting.
A status is read by its code only: 403 is the refusal for the plan, 402 and 429 a limit, 400 and 422 an unsupported request.
An API-key sign-in sends nothing.

Only the prompt and the reference pictures leave the computer, to xAI.

## Usage and Activity

What a picture session spent is booked on the account it ran on, under the task that asked (`recordUsage`, `docs/usage.md`): its turns' usage, with the image tool's own tokens, which the Responses API reports apart (`response.tool_usage.image_gen`), added to its input and output.
A Grok request is booked with the cost xAI reports in its answer's `usage.cost_in_usd_ticks` (ten billion ticks to the dollar, `grokUsage`).
A Codex picture's image tokens' estimated cost is priced at `gpt-image-2`'s listed rates, which Pi's catalog keeps only among OpenRouter's image models (`openrouter`, `openai/gpt-image-2`), with output picture tokens at its picture rate; when that listing is missing they add no cost, and the turns keep their own model's prices.
Its Activity line reads `Made a picture: <path>` once the call's answer says the picture was written (`CrewActions`, `src/core/tasks/crewActions.ts`); a refused or unfinished call reads as nothing.

## Where it runs

A picture is made on the crewmate's own computer, on that computer's own Codex accounts and Grok subscriptions, in its own folders; the switches are always the home's.
For a crewmate here the home makes it (`HomeImages`, `src/core/image/homeImages.ts`).
On a computer that runs work it is made there, beside the crewmate (`conversationImages`, `src/core/helper/besideImages.ts`), only when the home named `generate_image` among the session's tools.
That computer asks its home `inf:work:image-choice` before each call and again before each later account, which answers every row's switch and the Codex model to use, since only the home knows which models work may use; a home from before `grok-pictures` leaves the Grok switch out, which reads as off; an unanswered ask sends nothing, and the crewmate reads that the home could not be asked.
That computer keeps the plan refusals of its own accounts.
What a picture spent there is booked at the home with `inf:work:image-usage`, on the account and model it ran on there.
