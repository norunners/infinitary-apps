# A Claude crewmate's background command wakes it

INF-11200 found that Claude crewmates waited on their own background commands with `until ! pgrep -f ...` loops: 142 such loops ran in 78 tasks over 14 days, and two copies of one loop matched each other's shells, so neither ended until a 15-minute limit.
The Claude client's own text suggests a Monitor with an until-loop, while Pi crewmates are already told that a long command's result arrives as their next message.
The captain chose to give Claude crewmates the same rule on INF-11200's card.

What a crewmate is now told:

- A Claude crewmate's backend note, in both its tools and commands forms, adds after the pull request check sentence: "A command you started in the background wakes you when it ends, so keep working or end your turn; never wait on it with sleep, pgrep or an until-loop, in your bash or a Monitor."

Home: the Claude case of `crewmateBackendNote` (`src/core/pi/piResources.ts`); Pi's note keeps its own wording, and the first mate's text is unchanged.
A Claude crewmate's fixed context grows by about 40 tokens; the first mate's is unchanged.

Served sentences altered: none; the sentence is added.
