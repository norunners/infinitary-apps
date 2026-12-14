The shared host sign-in pieces Settings -> Integrations draws in the first mate's computer's group and in each other computer's group alike: the host chip, the code aside, the key aside and GitLab's browser aside (`src/renderer/src/settings/ForgeSection.tsx`, `ForgeBrowserAside.tsx`).
The tab's intro, the "Where your projects live" box and its computer groups, each code-host row ("GitHub · octo" over "clones and pushes · 2 actions"), its Commits as row, the order of a group's foot chips and Connections' quiet line "Nothing connected yet." are `components/integrations/IntegrationRow`'s; this page describes none of them.
Another computer's own code step is `components/devices/SignInOnAMac`'s, and Settings -> Projects holds no sign-in.
```jsx
<HostChip host={{host:"github.com",name:"GitHub"}} busy={false} onConnect={signIn}/>  // "+ GitHub"
<HostChip host={{host:"",name:"GitHub Enterprise"}} busy={false} onConnect={openKeyForm}/>  // a kind of server, always offered
<ForgeSignInStep view={{...VIEW, flow:{host:"github.com",userCode:"WDJB-MJHT",verificationUri:"https://github.com/login/device",expiresAt:EXPIRES}}} onRetry={signIn}/>  // a code on screen
<ForgeSignInStep view={{...VIEW, flow:null, ended:{host:"github.com",end:"expired"}}} onRetry={signIn}/>  // the code ran out
<KeyAside form={{host:"",server:{kind:"github",name:"GitHub Enterprise"}}} githubCli={false}/>  // a key for a new address
<KeyAside form={{host:"bitbucket.org",server:{kind:"bitbucket",name:"Bitbucket"}}} githubCli={false}/>  // Bitbucket's API token
<ForgeBrowserAside address="gitlab.com" server={{kind:"gitlab",name:"GitLab",browser:true}} ended={null}/>  // GitLab before a code
```
A host chip is the `ConnectChips` chip: a plus and a name, "+ GitHub", "+ github.example.com" for a host on the person's own server the app knows from a project there, or one per kind of server, "+ GitHub Enterprise", "+ GitLab" and "+ Bitbucket".
A host's chip is hidden once that host is signed in; a kind of server's chip stays, so another server can be added.
A host's chip reads "Connecting..." and is disabled while its code is asked for.
Its accessible name is "Sign in to GitHub", or "Sign in to GitHub Enterprise on Mac mini" in another computer's group, whose chip words never name the computer.
Never draw two chips with the same name: GitLab's public chip serves both gitlab.com and a GitLab server until gitlab.com is signed in, then the server chip adds another host.

The code aside opens under what started it, under the group's chips for a host not signed in yet or under a row signing in again, flush in the box, in `ConnectChips`' device-code shape.
It reads one `--text-sm` line "Enter this code on GitHub:" with the code in a mono `--bg-3` chip with wide tracking and a small secondary "Copy code" beside it; then the full address the code is entered at in `ConnectChips`' `.fm-sign-in-url` box; then a small primary "Copy code and open GitHub", which copies the code and opens that page, a small secondary "Copy address" with its inline "Address copied." status, and a ghost "Cancel"; then the `--text-sm --fg-3` line "Waiting for GitHub...".
Copy code copies only the code on screen and reads "Copying..." while the clipboard answers; then a polite live status says "Code copied." or, in `--danger`, "Could not copy the code.
Select it and copy it yourself."
When the system opener fails, as it does under WSL with no browser hand-off, the `--danger` `role="alert"` line "No browser opened.
Copy the sign-in address below and open it in a browser." sits above the address box until a later open works.
That feedback belongs to that code alone: a new code or a new try starts with none, and Copy code never opens the page or changes the sign-in.
A code that ran out reads "The code expired." with a small secondary "Get a new code", which takes the focus; a code the host could not be asked for reads "Could not reach GitHub - try again." with a small secondary "Try again".
The person saying no on GitHub's page is quiet: the aside simply closes.
GitHub CLI's line under a GitHub code is `components/integrations/IntegrationRow`'s.

A host with no code of the app's own - GitHub Enterprise, Bitbucket, or a GitLab host where the person chose a key - signs in with a key in the same place and the same flush shape, as one form named "Sign in to github.example.com" ("Sign in to GitHub Enterprise" for a new address).
It reads, top to bottom: one `--text-sm --fg-2` line, "Make a key on github.example.com, then paste it here.
It stays on this computer."; an "Address" label over a mono Input whose placeholder is the kind's sample address (`github.example.com`, `gitlab.com`, `bitbucket.org`), filled in for a host the app knows, which takes the host's name, a page on it or a project's address there; a small secondary "Make a key on github.example.com" that opens the host's own page for making one with what that page can tick already ticked, disabled until the address names a host; a "Key" label over a mono password Input; a polite status line in `--danger` for what went wrong; then a small primary "Sign in" (pending "Checking..."), a small secondary "Use browser sign-in" for GitLab, and a ghost "Cancel".
Bitbucket's key is made on the person's Atlassian account, so its line reads "Make a key on your Atlassian account at id.atlassian.com, then paste it here.
It stays on this computer." and a `--text-sm --fg-3` line under it names what to tick there, "Choose Create API token with scopes, pick Bitbucket as the app, and tick these scopes: ..."; a Bitbucket Data Center address names the server itself, with "Give the token Project read and Repository write permissions."
The opening line and the Make a key button follow the address as it changes, so both always name the same host.
The address takes the focus for a new address, the key for a host the app knows, and Enter in either field signs in.
The key field clears whenever the host answers, kept or refused, and the key never comes back to the window.
What went wrong is one sentence naming the host: "github.example.com did not accept that key.
Make a new one and try again.", "Could not reach github.example.com.
Check the address and your connection.", "github.example.com did not answer as GitHub Enterprise does.
Check the address.", "That is not a key from github.example.com.
Copy the whole key and paste it again.", "Enter your GitHub Enterprise address, such as github.example.com." for an address that names no host, and for github.com "github.com signs in with its own button above."
A check that could not run at all reads "Could not check the key.
Try again."
Where GitHub CLI is on the computer, a GitHub Enterprise form closes with GitHub CLI's line for its address.
In another computer's group the same forms name that computer: "It stays on Mac mini."
Never the words credential, OAuth, device code or keyring: the forms say "key" and "code", and "token" only where the host's own page names it so (Bitbucket's); GitHub CLI is named only as `copy/Vocabulary` allows, and nothing suggests a project needs a host.

GitLab's chip opens browser sign-in in the same place, with gitlab.com filled in; changing Address picks the person's own server.
Before a code it reads, top to bottom: one `--text-sm --fg-2` line, "Sign in on gitlab.com in your browser.
Your sign-in stays on this computer."; Address as in the key form; a disclosure "Register Infinitary once per server"; a mono "Application ID" field; the `--text-sm --fg-3` line "Browser sign-in needs GitLab 17.9 or newer.
If your server limits registration, ask its administrator for an Application ID or use a key."; a polite `--danger` status; then a small primary "Get a sign-in code" (pending "Starting..."), a small secondary "Use a key instead" and a ghost "Cancel".
The disclosure holds five numbered steps naming the chosen host, with GitLab's own field names and values in mono: open its applications and choose `Add new application`; name it `Infinitary` and set `Redirect URI` to the host's `/oauth/device` page, which this code sign-in does not use; turn off `Confidential` and select `api` and `write_repository`; turn on `Device authorization grant`; save and paste its `Application ID`, never its `Secret`.
Under the steps a small secondary "Open applications on gitlab.com" opens that page, disabled until the address names a host.
The disclosure is open until the host has an Application ID from an earlier sign-in, and an address naming another host opens it again and clears the Application ID.
A refused start reads one sentence naming the host and what to change on its application, never the server's own words; any other failure reads "Could not start browser sign-in.
Check the address and Application ID, or use a key instead."
Once started, its code is the code aside above, not a second browser layout.
The app has no shared gitlab.com registration, so it guides the same registration there; an administrator can supply an Application ID on a restricted server.
Use a key instead and Use browser sign-in switch between the two forms in place, keeping the typed address and never a key.
All fields and buttons are the `Input` and `Button` primitives, in Tab order with their focus ring.
