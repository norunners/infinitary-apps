---
title: Subscriptions and allowance
description: How to add your AI subscriptions, read how much of your plan's allowance is left, and what your crew does when it runs out.
---

Your first mate and your crew work through the AI subscriptions you already have.
You manage them in Settings, under **Intelligence**, in the **AI subscriptions** list.

## Add a subscription

1. Open Settings and choose **Intelligence**.
2. At the foot of **AI subscriptions**, under **Add account**, choose your provider: Codex, Grok, Claude, Kimi Code, Copilot, OpenCode Go, OpenRouter or Amazon Bedrock.
3. Sign in the way the provider asks.
   Some open your browser, some show a code to enter on their site, and some take a key you paste.
4. When the sign-in finishes, the new account appears in the list.

You can add more than one account of the same provider.
Its button then reads **Add another Codex account**, for example.

When you sign in to another account here, its new row asks once where to use it. Leave **All projects** selected, or choose **Selected projects** and tick the projects you want.

## Name your accounts

Each account has a label, so you can tell a personal account from a work one.
When the sign-in does not name the account, a name box opens so you can type one.
To change it later, open the account's menu and choose **Rename**.

A Claude account is different.
Each one signs in through Claude Code's own sign-in in your browser, into a Claude Code folder of its own in your home folder, beside Claude Code's own, so you can add more than one.
Its row shows who is signed in and their plan, and it has no **Rename**.
Its row also says which login it uses: one signed in for Infinitary only, or the Claude sign-in your terminal uses.
A subscription's limits assume ordinary use by one person.
Each must be your own Claude subscription, and the same Claude account cannot be added twice.
A Claude account added before this keeps using your Terminal's Claude login until it signs in once more; a card asks for that sign-in, and your Terminal's login stays as it is.
Your own Claude Code setup, such as your instructions, skills and plugins, still comes from your Claude Code folder.

When a Claude account runs out of allowance, the tasks on it move by themselves, between turns, to the Claude account with the most allowance left that their project may use, and each conversation carries on there.
Your first mate moves the same way, only to an account set to **All projects**, and Activity says so each time; nothing moves back when the first account resets.
When you move your first mate to another provider from a pause card, a card offers to move back once the original account can serve again; press **Stay on** to keep your current provider so later recoveries stop asking.
If no account the project may use has allowance, the work waits for the reset.
When your first mate offers on a card to move waiting Claude work to another account, the card counts the tasks stopped until the reset apart from idle tasks, which move with the same click.

## More than one Claude subscription

On this computer, add one Claude account for each Claude subscription you have: each signs in to a folder of its own, as above, so your crew can use them side by side.

A computer that runs work for you holds its Claude accounts the same way.
Under that computer in **Settings → Intelligence**, press **Claude** under **Add account**, open the link, sign in to Claude in your browser, and paste the code Claude shows into the box: it goes to that computer once.
Each account keeps its login in a folder of its own there, so the Claude sign-in a terminal there uses stays as it is.
To add another Claude subscription there, press **Add another Claude account** and sign in the same way.
Work that runs on that computer uses its own Claude accounts, the account set to **Prefer for crew work** first, then the one with the most allowance to spend.
Work there uses only the accounts there whose **Use on** includes its project.
When an account there runs out mid-task, the tasks on it move by themselves, between turns, to another Claude account there with allowance left that their project may use, and the work stays on that computer.
**Disconnect** signs that account's folder out there.

A Claude account connected there before this keeps the terminal's sign-in, with **Claude sign-in on** and that computer's name under its name.
Your first mate asks once on a card to sign it in once more: press **Sign in**, open the link and paste the code, and the account moves into a folder of its own there.
The card names the organization the account last signed in under, and asks again if a sign-in leaves the account on the terminal's sign-in.
If you put the card away first, the account keeps its own **Sign in** on its row there.
See [A computer that runs work](/your-other-computers/#a-computer-that-runs-work).

Each Claude account must be your own subscription.
Anthropic's terms don't allow sharing a sign-in, and its plan limits assume ordinary, individual use.

## Your Google AI plan through Antigravity

Antigravity runs your crewmates only, never your first mate.
Infinitary runs Antigravity CLI as Google ships it and hands each crewmate a whole task, the use Google's terms and [Google's reply on the Antigravity CLI issue tracker](https://github.com/google-antigravity/antigravity-cli/issues/2065) allow.
Its chip sits with the subscriptions marked **crew only**, and your first mate runs on another subscription.
If your first mate was on an Antigravity model, Infinitary moves it to the automatic pick among your other subscriptions when it next starts, and a card names the new model; with no other subscription connected, the first screen asks you to connect one.

If Google's Antigravity CLI (`agy`) is installed on your computer, **Add account** also offers **Antigravity**, so your crewmates can work on the Gemini models in your Google AI plan.
Infinitary runs Antigravity CLI, which Google installs separately from its Antigravity app and IDE.
Without it, the **Antigravity** chip is greyed out with **install Antigravity CLI first**, and the **Install Antigravity CLI** link beside it opens [Google's install page](https://antigravity.google/docs/getting-started/?tab=cli).
On a Mac with the Antigravity app or IDE but no Antigravity CLI, resting on the chip says so.

A paired computer that runs work can also use its own Antigravity installation and Google sign-in.
Choose **Antigravity** under that computer’s **Add account** controls after updating both computers.
Before you sign in, Infinitary shows what Google's terms say: they let another app run Antigravity unchanged, only your crewmates run on it, and if Google decides a use breaks its terms, it can suspend your Antigravity access, which you can appeal.
When a crewmate's work comes back with a provider's refusal, such as that suspension, your first mate moves the task to another provider and holds that account, so no new crew work starts there and crew work already on it waits; a card quotes the provider's words, and **Resume crew work there** on it ends the hold. The account your first mate itself runs on is never held this way.
Infinitary uses the Google account Antigravity CLI is signed in to on each computer and saves no sign-in of its own, so it never sees your password or tokens.
If Antigravity CLI is not signed in yet, **Sign in with Google** starts its own sign-in: open the Google link and paste the code back in Settings, at the home for a computer that runs work.
Each computer connects one Antigravity account, which must be your own Google AI plan, and its row shows your plan tier and the name you give it, never your Google address.
To use another Google account, sign Antigravity CLI in to that account on the computer; Infinitary follows it.
Stop any Antigravity work on that computer first, since a running Antigravity CLI can write the earlier account back.
If you had connected more than one Antigravity account on a computer, Infinitary keeps the active one, removes the others, deletes the Antigravity sign-ins it had saved, and a card says so.
Infinitary asks Antigravity which Gemini models your plan offers right after you sign in, when it starts, every few hours and when you open **Intelligence** in Settings, without sending a message, so a model Google adds to your plan shows up on its own.
Antigravity's Orchestrator models are left out because they work only inside Antigravity.
Its allowance is read every five minutes while your crew works on it, and when you open **Intelligence** or press **Refresh**.

## Read your plan's allowance

<img class="picture-dark" src="/pictures/subscriptions-dark.webp" alt="Settings, Intelligence section: two accounts in AI subscriptions, Codex and Claude, each with a session meter and a weekly meter, and one saved reset on the Codex account, then the Add account buttons, the Connection file row and First mate model." width="1048" height="524" />
<img class="picture-light" src="/pictures/subscriptions-light.webp" alt="Settings, Intelligence section: two accounts in AI subscriptions, Codex and Claude, each with a session meter and a weekly meter, and one saved reset on the Codex account, then the Add account buttons, the Connection file row and First mate model." width="1048" height="524" />

Each account shows a small meter for every allowance its provider has, such as a session and a week.
The number is how much is left.
Rest the pointer on a meter to see when it resets.

- The bar turns amber when you are ahead of the clock: spending faster than an even pace would last until the reset.
- The number turns amber below half, and red below a fifth.
- Beside the meters, one word sums up the account: **on pace**, **empty in** a time, or **empty now**.
- **as of 3h ago** means the last reading is old, so its numbers are dimmed.
  A Claude reading stays old while Claude refuses the saved sign-in or asks Infinitary to wait, since Infinitary then stops reading it.
  It is read again once the sign-in changes or work runs on that account, after Claude's wait, or when you press **Refresh**.
  While Claude refuses the sign-in, Infinitary also asks Claude Code to renew it every 30 minutes, and reads it again once it does.
- A dash means that allowance was not read.
- A Codex account that holds [saved resets](#saved-codex-resets) says how many under its meters.

**Refresh**, at the top of the list, reads every allowance again.
Infinitary does not read an allowance for OpenRouter, or for a custom API without an allowance reader, and the row says so.
Amazon Bedrock is billed by use on your AWS account.
OpenRouter, Amazon Bedrock and each custom API without an allowance reader show what they spent this calendar month, as Infinitary estimates it from the work it recorded on any of your computers.
The line counts replies that had no price or reported no tokens, and never reads them as free.
When a custom API's model has no price, the line names it, and **Add prices** opens that model's **Name and price** in **Edit**.
The estimate is a guide, not a bill: your provider's bill is final.

### Claude Code access through a hub

When your company's Claude Code settings give you access through its own hub, the **Claude Code access** row can't read that allowance by itself.
Choose **Allowance reader** in the row's menu, or search for **Set an allowance reader**, and type a command that asks your hub how much is left.
**Check now** runs it once and shows what it read.
**Save** shows the whole command first, and only **Run it and save** sets it.
Infinitary then runs it every five minutes and when you press **Refresh**, from your home folder on the computer that keeps the account, and stops it after a minute.
The row shows what it read, how old the reading is, and a **Reader** tag.
When the hub refuses work, Infinitary runs the reader at once, and an allowance it reads at 0% pauses the account until that allowance resets.

The command prints one reading as JSON:

```json
{"windows":[{"id":"seven_day","left_percent":62,"resets_at":"2026-12-07T17:00:00Z","window_seconds":604800}],"plan":"optional"}
```

Each window needs an `id` and a `left_percent` from 0 to 100; `resets_at`, `window_seconds` and `label` are optional.
The ids `five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet` and `monthly` keep their usual meaning, and any other id counts for the whole account.
When the command fails or prints anything else, the row keeps its last reading with its age, never a zero.

## Amazon Bedrock through your organization

When you add Amazon Bedrock, Infinitary asks where its requests should go: **Straight to AWS** or **My organization's address**.
Type your organization's address, and Infinitary shows its host and the network it is on: this computer, your organization's network or the public internet.
Press **Send requests there** to approve it.
Requests then go only to that address, only while its name still points to that network, and only when its certificate is one your computer trusts.
Amazon Bedrock requests, those sent straight to AWS included, no longer go through a proxy set in your computer's environment.
If your organization's address signs requests itself, choose **No key: my organization's address signs requests** instead of a profile or key.
When Claude Code on your computer already uses Amazon Bedrock, the sign-in starts with its address, region and profile filled in, and says where they came from.
The account's row then says which address its requests are **sent through**.

## Choose which account does what

Open an account's menu, the three dots on its row, for these choices.
Its settings come first, each with a switch that shows whether it is on; picking one turns it on or off and leaves the menu open.

- **Prefer for crew work** makes your crew use this account first.
  A ✱ marks it.
- **Paused** stops all work on this account while its switch is on.
- **Use on** sets which projects may use this account: **All projects**, the default, or **Selected projects**, ticked in a list that opens under the row.
  A limited account shows how many, such as **2 projects**.
  Search by a project's name or key, or use **Select all shown**.
- **Disconnect** removes the account from Infinitary.

A project's work uses only accounts set to **All projects** or that list it, on this computer and on your other computers.
Work tied to no project, such as your first mate's own conversation, uses only accounts set to **All projects**, and your first mate stays on the account you pick for it.
When no account may run a project, its work waits, and a line in your feed says which project and where to allow an account.

When you have two or more accounts of the provider your first mate uses, Settings lets you pick which one your first mate answers on.
A **firstmate** tag marks that account.

## New models

When a provider starts offering one of your accounts a new model, it appears under **Not in use** in **Models**, and a line in your feed says so.
Infinitary checks each account's models when it starts, about every four hours, soon after your plan changes, and when you open **Intelligence**.
A check sends no prompt, so it uses none of your allowance.
Amazon Bedrock and custom API connections are not checked this way.
To check one account right away, open its **⋯** menu and choose **Check for new models**.
It uses no allowance, and the row then says **Checked just now** or why the check could not run.

## When an allowance runs out

Your crew moves on by itself.
New work goes to a model with allowance left.
If none is left at that level, crew work drops to a weaker model or waits until the allowance resets.

When your first mate's own account runs out, it first moves to another account of the same provider that still has some.
If there is none, a card says **Your first mate has used up its allowance**.
Your words wait, and nothing is lost.
On the card you can choose **Recheck allowance**, move your first mate to another provider, or **Open settings**.
If a recheck finds nothing changed, the card also offers to try your provider again, such as **Try Claude again**, for when your first mate reaches it on another sign-in; if the allowance is still used up, it pauses again.

Some providers can keep answering on credits you set up with them.
For a Claude or Codex account, the menu holds **Keep going on credits**.
Your crew then spends credits only after every included allowance.
Infinitary never buys credits or sets their limit; the provider's own site does.

### Saved Codex resets

ChatGPT can give a Codex account saved resets.
Each one refills an allowance before it resets by itself.
The account's row says how many it holds and where to use one, such as "1 saved reset · use it on chatgpt.com".

While one can be used now, the account's menu holds **Use a saved reset**.
The card that says an allowance is used up says so too, with the same button and a link to the usage page on chatgpt.com.
Infinitary then has Codex on your computer use the reset that expires first.
This needs Codex 0.143 or later, and the first time Codex asks you to sign in to that ChatGPT account.
A used reset cannot be given back.
Activity says what happened, and how many are left.

Infinitary can also use them without a click.
Turn on **Use saved resets on their own** in the account's menu, or on that card; it is off until you do.
Infinitary then uses one only when work waits and no account has room, and only when waiting for the allowance to refill would take long.
Accounts with allowance left always come first.
Activity says each time it uses one.

## Sign in again

A sign-in can lapse.
When it does, the account's row says **sign in again** and shows a **Sign in** button.
Choose it and sign in the way you did the first time.
This renews the same account, with its label and choices kept.
Your first mate also asks on a card, which names the computer when the account is on another computer that runs work.

## Custom API

If your organization runs its own AI server, choose **Custom API** under **Add account**.
Give it a name, the server's address, a key if it needs one, and the models to use.
**Fetch from server** lists the server's models: type in **Filter models** to narrow the list, press a model to add it or press it again to take it away, or press **Add N shown** to add every chat model the list shows.
Each model added from the list takes the context and output sizes the server states. When its model list states none, as a LiteLLM server's does, Infinitary also reads LiteLLM's model info once for the sizes; a size you type always stands.
When the server states no sizes at all, a model whose reasoning profile lists them in the catalog offers **Use these sizes**, which fills in both for you to change; your server's own limits may be lower than the catalog's.
**Save** checks each model before your crew can use it.
You then choose on the **Models** board whether your crew uses these models.

### Your organization's certificates

If your organization's server uses a certificate from its own certificate authority, **Save** says the server's certificate could not be verified and shows **Organization certificates**.
Choose your organization's CA certificate file there: a `.pem`, `.crt` or `.cer` file, the binary form Windows exports included.
Infinitary lists each CA certificate in the file, and names each certificate it leaves out: a server's own certificate, an expired one or a second copy.
Tick **I approve these certificates only for this private connection** and press **Save**: only the listed CA certificates are saved, and only this connection trusts them.
If the file is refused, the line under the field says why, such as a private key in the file or a PKCS #7 bundle.

### Reasoning on your own server

When no **Reasoning profile** fits a model, leave **Find when checking** selected to let Save look for a setting the server follows.
Save keeps a setting after it observes a change in the model's reasoning and checks the levels the setting offers, or, for levels your server lists, after the server accepts them, as below. It can make up to four extra short discovery requests per model; a paid server may charge for them.
When Save finds a setting, the model's line says **Follows your reasoning level**, or **Reasoning on at every level** when the server only has a switch.
When your server's model list names a model's reasoning levels, its line says **Server lists** and those levels, and Save tries exactly those, **Extra high** and **Max** included, at two short requests each. The model then offers only the listed levels the server accepted; a level the server refused is named on the line after **Not offered: the server refused**.
If no reply shows the setting change the model's reasoning, as on a server that hides it, the model still offers the listed levels the server accepted, and its line says **Level sent · reasoning not shown**.
Choose **Model's own · nothing sent** to skip discovery. If you choose it or Save finds nothing, Infinitary sends no reasoning setting.
The **Models** board then shows its reasoning as **Model's own**: the model reasons, or not, as its server decides.
If **Save** sees the model reason anyway, its line shows **Reasons on its own**.
If your server refuses the settings a model's **Reasoning profile** sends but answers without them, **Save** says so under that model's reasoning and keeps the profile you chose.
Press **Find when checking** there to let Save look for a setting the server follows instead; **Cache retention** then turns to **None**, since the answered request sent no cache setting.

**Cache retention** offers only the options the model's protocol and **Reasoning profile** allow, and a line under it says why the others are off.
On Chat Completions or Responses, **Short** and **Long** need a profile that caches there, though the server may still cache on its own; on Anthropic Messages, **Long** needs a profile with a one-hour cache; a picked profile that lacks an option says so.

### A custom API's allowance

When a custom API connects with **Connect with → Token command**, it can also have an **Allowance reader**: a command that asks the server how much allowance is left and prints it as the same JSON as [a Claude Code access reader](#claude-code-access-through-a-hub).
The field sits under the token command, and **See the JSON format** opens that JSON.
**Save** shows the whole reader beside the token command and approves both; changing only the reader checks no model again.
Infinitary then runs it every five minutes, and the connection shows what it read, how old the reading is, and a **Reader** tag.
Your crew then weighs that connection's models by the allowance left, as it does a subscription's.
When the server refuses work as too many requests, Infinitary runs the reader at once, and an allowance it reads at 0% pauses the connection until that allowance resets.
Without a reader, the connection's allowance stays unknown.

### A spending budget

OpenRouter, Amazon Bedrock and a custom API without an allowance reader can have a spending budget instead: an amount in US dollars per day, week or month.
Set it from the account's menu with **Spending budget**, from a custom API's **Budget** button or **Edit**, or with **Set a spending budget** in command search.
A day starts at midnight, a week on Monday and a month on the 1st, in this computer's time.
Infinitary counts what the account spent in that period from each model's price, on any of your computers, and your crew weighs the account as it weighs a subscription's allowance.
While spending is behind an even pace to the end of the period, the crew uses the account more; once it is ahead, the crew uses other accounts first.
When the budget is spent, the account pauses until the next day, week or month starts.
With two or more OpenRouter or Amazon Bedrock accounts, give each one a budget: until every one has one, they are all weighed as they are without a budget.
A custom API needs a price or **Free** on every model first, and a custom API whose models are all **Free** has nothing to count.
When replies had no price or no token counts, the row says its amount is at least what it shows; with no priced reply yet, the account is weighed as it is without a budget.
An allowance reader, when set, wins over a budget.
**Why this model** and the card for a spent allowance name the budget.

### Connections from a file

If you already keep your connections in a file in Pi's `models.json` format, Infinitary can read them from it.
On the **Connection file** row under **AI subscriptions**, press **Choose file** and pick the file.
Infinitary only reads the file: it never changes it, and it never uses a key written in it.

Each connection the file defines appears marked **From your file** and **Not approved yet**.
Press **Approve**, type this computer's own key and any model size the file leaves out, then **Save**, which checks each model.

Infinitary follows the file after that.
A new name or price applies at once, and a changed limit checks that model again.
A changed address, protocol or header pauses the connection until you press **Approve again**.
A connection that leaves the file is paused, never deleted.
**Stop reading** stops following the file, and the connections you approved stay.

### On your other computers

When another computer runs work for you, a custom connection's row offers **Use**, naming that computer.
You type that computer's own key, and it keeps the key itself; this computer keeps no copy.
With that key it checks the first model this computer already checked, then reuses this computer's checks for the other models its own model list names; it checks any other model itself.
Later changes to the connection follow it there.
See [Your other computers](/your-other-computers/).

## Usage

Settings → **Usage** shows how much your first mate and your crew have used, across every project.
It opens in **Estimated $**; under **Show usage as** you can switch to **Tokens**.
Choose a **Period** and the kind of **Work** to count.
Estimated dollars are a guide to value, not a bill.

**Cost per task** charts what a finished task costs, its reviews included.
Each point is the median of the tasks that finished in the seven days before it, and the band holds the middle half of them.
A line that climbs means tasks are taking more work than before.
**Projects** and **Kinds** narrow it to the work you want to compare.

**Recent tasks** lists what each task used.
Use **Sort** to show newest tasks or the highest estimated cost first; **See more** adds ten tasks at a time.

**Wrapped**, at the top right of Usage, draws a picture of what your crew did, for you to post.
In December a **Wrapped** button in the top bar opens it too, and your first mate can offer it when you ask to see it.
Choose a **Look**, **Colors** and a **Period**, and add your name if you like.
Press a number on the picture to swap another one into its place; **Reset numbers** puts them back.
**Save picture…** asks where to keep it, starting in Downloads, and **Copy picture** puts it on the clipboard.
Wrapped remembers your choices for next time.
It is drawn on your computer, and nothing is uploaded.

Under **Intelligence**, **Ask before a task spends more than** sets an amount.
A task that passes it stops at a safe point and asks you on a card before it spends more.

## Web search

Under **Intelligence**, after **Models**, **Web search** lists what your crew may search the web with, each with a switch.

- **Codex** searches with your Codex plan and counts on its allowance; your crew's queries go to OpenAI. It shows while a Codex subscription is connected.
- **Claude** searches with your Claude plan and counts on its allowance; queries go to Anthropic. It shows while a Claude subscription is connected.
- **Brave Search** and **Exa** show once you add them with your own API key, after your plans; their queries go to that service, billed to your key.
- **Exa Free** is Exa's free public search, with no account; Exa may keep the queries it gets. It is always there, last.

Every source starts allowed.
A crewmate searches with its own plan's search when that source is allowed, and otherwise with the first allowed source in the list.
A crewmate working on another of your computers searches from that computer, with the subscriptions connected there, and skips a plan that computer has none of.
Only the words it searches for are sent, never your project.
When Exa Free is busy, the crewmate hears that it is limited for now and tries again later or uses addresses it knows.
Turn every source off and your crew has no search tool.
Tab reaches each switch, and Space turns it on or off.

Under the list, **Add search service** offers **Brave Search** and **Exa with your key**, for a search service you pay for with your own API key.
Choose one, paste its API key and choose **Add**; the field never shows the key, and Escape cancels.
Infinitary keeps the key in [Secrets](/secrets/) and sends it only to that service, with each search.
The service then shows in the list after your plans and before Exa Free, with its own switch.
If the service refuses your key, its row says so: remove the service, then add it again with a working key.
To remove a service, choose **Remove** on its row, then **Remove service**; Infinitary forgets its key.

## Image generation

Under **Intelligence**, after **Web search**, **Image generation** lists what your crew may make pictures with, each with a switch.

- **Codex** makes pictures with OpenAI's image model through your Codex plan and counts on its allowance; the crewmate's prompt and the pictures it names go to OpenAI. It shows while a Codex subscription on a paid plan is connected, on this computer or on one that runs your work.
- **Grok** makes pictures with xAI's Grok Imagine through your Grok subscription and counts on its allowance; the crewmate's prompt and the pictures it names go to xAI. It shows while a Grok subscription is connected, on this computer or on one that runs your work; a Grok API key never makes pictures.

Each starts on.
A crewmate makes a picture when its work needs one, such as an icon, a sprite or an illustration, and saves it as a new PNG or JPEG in its working copy or task folder, never over a file.
It looks at each picture before it uses it.
Your crew tries Codex first, then Grok. Grok makes only JPEG pictures with no transparent background, so a PNG or a transparent picture comes from Codex alone.
A crewmate working on another of your computers makes its pictures there, with the subscriptions connected on that computer.
Codex Free plans make no pictures, and once a plan's allowance is spent your crew makes none on it unless **Keep going on credits** is on for that account.
Your crew makes Grok pictures only while the Grok meter shows shared credits left.
Turn a switch off and your crew makes no pictures with it.
Tab reaches each switch, and Space turns it on or off.

## Long conversations

When a conversation grows long, your first mate and crew summarize it and carry on from the summary, so each message costs less and still fits the model.
Under **Intelligence**, **Summarize long conversations at** sets where that happens.

- **Automatic** summarizes at 300,000 tokens, or sooner where a model charges more past a lower point.
- **150,000 tokens**, **200,000 tokens**, **300,000 tokens** or **500,000 tokens** summarizes at that number, or at a model's own limit when it is smaller.
- **Each model's limit** summarizes only near each model's own limit, which can be a million tokens.

Close to a model's own limit, a conversation summarizes a little sooner than its point, while the summary still has room to be written.
A lower number costs less; a higher one keeps more of the conversation in full.
When the number you pick lets a model run past a point where its requests cost more, the row names that model and the point.
A conversation already open follows a change at its next message, on your other computers too; a conversation with Claude follows it when it next starts.
