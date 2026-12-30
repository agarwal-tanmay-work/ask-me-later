# Ask Me Later

**An agent that never waits for you.** When it reaches a decision that is yours, it copies its whole computer, once for each answer, and finishes every version. Answer whenever you like. Yours is already done.

> "When you come to a fork in the road, take it." (Yogi Berra)

![One computer meets a question and becomes two, then four, then eight. Each finishes a different version of the same bakery website.](docs/demo.webp)

**Thirty seconds:** open the page, answer Biscuit's three questions, and see how many days ago your website was finished.

**[Try it live](https://aml-hub-camie.sprites.app)** · **[Watch the film](https://agarwal-tanmay-work.github.io/ask-me-later/ask-me-later.mp4)** (two minutes, with captions) · **[See what it made](https://github.com/agarwal-tanmay-work/ask-me-later-roads)**, where every answer is a branch

Built for [Fly.io Hack-mas 2026](https://fly.io/hackmas/) on [Sprites](https://sprites.dev). No framework, no build step, one dependency. It runs on Fly.io's free $1, with a free model, and there isn't a key on any machine.

If the live page is off by the time you read this, its $1 has run out. [This copy](https://agarwal-tanmay-work.github.io/ask-me-later/) plays the same real run, and you can answer it yourself.

## In one minute

1. You give it a job and a folder, and leave.
2. It works until it finds something only you can decide. *"Thirteen of your thirty-one reviews are about the dog, not the bread. Hero: Biscuit edge to edge, or a morning bun in a butter circle?"* (Its words, not ours.)
3. It doesn't stop. It **checkpoints** its Sprite at that exact moment and **forks** it, once per answer. Each copy is told something different and carries on.
4. At the next question they split again. Three questions make eight finished versions.
5. You answer hours later. The version you picked was finished before you answered, and the page shows both times.
6. Nothing has been sent, booked or published. You press **Make it real**, and that one version is carried out, once.

```
npm install
npm start          # then open http://localhost:8080
```

That runs on any machine with Node 22.18 or newer, with no account and no key. It is a **rehearsal**, with stand-ins for Sprites and for the model, and the page says so. [Put it on Fly.io](#put-it-on-flyio) and both are real. That takes one command and about three minutes, and it fits on the Free plan:

```
npm run deploy -- your-org --free --openrouter --github you/your-repo
```

## Contents

- [The problem](#the-problem)
- [One job, from start to finish](#one-job-from-start-to-finish)
- [Why this needs Sprites](#why-this-needs-sprites)
- [How it works](#how-it-works): [the parts](#the-parts), [the mind is a file](#the-mind-is-a-file), [an answer is a tool result](#an-answer-is-a-tool-result), [one question, step by step](#one-question-step-by-step), [versions and computers](#versions-and-computers), [with fewer computers](#with-fewer-computers), [changing your mind](#changing-your-mind), [making it real](#making-it-real), [a run is a list](#a-run-is-a-list)
- [Guessing what you'll say](#guessing-what-youll-say)
- [What each connector does](#what-each-connector-does)
- [Reading the map](#reading-the-map)
- [When things go wrong](#when-things-go-wrong)
- [Security](#security)
- [What it costs](#what-it-costs)
- [Put it on Fly.io](#put-it-on-flyio)
- [Every setting](#every-setting)
- [Give it your own jobs](#give-it-your-own-jobs)
- [Reference](#reference): [the agent's tools](#the-agents-tools), [the copy's two doors](#the-copys-two-doors), [the hub's addresses](#the-hubs-addresses), [every event](#every-event)
- [Where things are](#where-things-are)
- [Choices, and why](#choices-and-why)
- [Tests](#tests)
- [What has been checked, and what hasn't](#what-has-been-checked-and-what-hasnt)
- [Known limits](#known-limits)
- [Design](#design)
- [Fair questions](#fair-questions)
- [Licence](#licence)

## The problem

Leave an agent running overnight and you will probably find it stopped at a question it asked five minutes after you went to bed. There are two usual fixes, and both are bad:

- **It guesses.** You find out in the morning that it guessed wrong, and the night is gone.
- **It asks everything up front.** But the good questions turn up halfway through. It can't ask whether the dog should be the star of your website until it has read your reviews and counted.

There is a third way, if the agent lives on a computer that can be copied. Don't guess and don't wait. Do both, and let the owner pick which one was real.

It sounds wasteful, and it isn't. Everything before a question is done once, because a copy starts with all of it: the files, the half-finished work, and the conversation. Only what comes after the question is done twice.

## One job, from start to finish

The front page has three demo jobs with real input files. This is the first one.

**The job.** *"Make a one-page website for my bakery. Everything you need is in the folder."* The folder has [five files](jobs/bakery/files): about, hours, a price list of 23 items, three months of sales, and 31 reviews. It also has an art kit to build the page with.

What follows really happened, on December 27, 2026, on Fly.io's Free plan, with a model that costs nothing. Every question below is in the agent's own words. You can [play it back](https://aml-hub-camie.sprites.app), read [its log](https://aml-hub-camie.sprites.app/api/runs/3jqtxxb64mj2/log), or clone [the branches it left](https://github.com/agarwal-tanmay-work/ask-me-later-roads).

**Before it asks.** The agent reads all of the folder, sorts the sales and counts the reviews. After 1 minute 43 it reaches a decision that isn't its own.

**The first question.** *Holiday sweater edition, or the plain page?* "It is Dec 27 and your knitted bunting is in the window until January 6, so the holiday look is still true." Its computer is saved here. "Plain page" is likelier, going by what this owner has chosen before, so that version stays where it is. "Holiday sweater edition" gets a copy of the computer, 4.9 seconds later.

**The second question.** Both versions now find the same surprise, separately. *Hero: Biscuit edge to edge, or a morning bun in a butter circle?* "Thirteen of your thirty-one reviews are about the dog, not the bread, and Biscuit sits in the window every morning until eleven." Two versions become four.

**The third question.** *Which three reviews: about Biscuit, or about the baking?* "The two sets make the page read completely differently." Four become eight.

**Eight endings**, 7 minutes 24 seconds after it began.

| | Dressed | Leads with | Quotes | Finished |
| --- | --- | --- | --- | --- |
| **A** | plainly | Biscuit | dog stories | on the first computer all the way, as the likeliest |
| **B** | plainly | Biscuit | the baking | |
| **C** | plainly | the bun | dog stories | |
| **D** | plainly | the bun | the baking | |
| **E** | in an ugly sweater | Biscuit | dog stories | |
| **F** | in an ugly sweater | Biscuit | the baking | |
| **G** | in an ugly sweater | the bun | dog stories | |
| **H** | in an ugly sweater | the bun | the baking | |

With room for eight copies, that takes one starting computer and **seven** forks, not eight, because the likeliest answer never moves. The Free plan has room for one. So this run made one fork and went back to a saved moment six times, and ended up with the same eight.

![All eight versions are finished and the first question is still open.](docs/question.png)

**You answer.** Click three options, or type *"the sweater, Biscuit, and dog stories"*, or say it out loud. The line lights up from the first question to **E**, and the page tells you how long ago it was finished.

![The version you picked was finished before you answered.](docs/chosen.png)

**You change your mind.** Press *Change* on any answer. That version is finished too, so nothing has to be done again. If none of the options is right, type your own. It goes back to the moment it asked, takes your answer from there, and does that one as well.

**You make it real.** Until now nothing has gone anywhere. Press **Make it real** and the hub does it, for this version, once: it merges that branch, and [the page is on the web](https://agarwal-tanmay-work.github.io/ask-me-later-roads/bakery/).

![Looking at one finished version.](docs/viewer.png)

The other two demos are plans rather than pages. [A New Year's Eve dinner for six](jobs/dinner/files) has a late shift, one small oven, a nut allergy and a budget that doesn't quite add up. [A flight that got moved](jobs/flight/files) has a workshop, a dog who can't be left alone for more than five hours, and a deadline at midnight. In both, the first answer changes what the second question even is. If Asha collects the cake, it asks whether she can start dinner. If you bake it, it asks when.

## Why this needs Sprites

You can start eight containers anywhere. What you can't do is take one that is halfway through a thought and split it, disk and all, in a few seconds. Everything here rests on that.

| Sprites can | so the agent can | and without it | how it is used |
| --- | --- | --- | --- |
| **Checkpoint** | keep the exact moment it asked | changing your mind means starting again | one per question and one per ending |
| **Fork** | live out every answer from that moment, at the same time | every version repeats the same reading and groundwork | one per answer beyond the likeliest |
| **Restore** | reach all eight endings with a single computer, one after another | you need a paid plan to try it | when there are no more computers to be had |
| **Connectors** | think and publish without holding a key | copying the computer copies its keys, seven times | from the hub only, at `http://sprite.internal/v1/gateway/…` |
| **Network policy** | seal every copy off from the internet | a copy following the wrong answer could do something real | `{"domain":"*","action":"deny"}` on the seed, inherited by every fork |
| **Service grants** | let the hub, and only the hub, talk to a copy's mind | a token on every machine | five grants from `aml-hub` to `aml-copy` |
| **A public service** | show you any version on the computer that made it | you take our word for it | `view`, open to `sprite_public_internet` |
| **Services** | have a copy up and answering as soon as it exists | something has to log in and start it | `mind` and `view`, saved in the checkpoint |
| **Sleep and wake** | keep the versions you didn't pick, cheaply | eight idle servers, or seven lost answers | copies go to sleep by themselves after 30 seconds |
| **Keep-awake** | stay up while copies are working, and not a minute longer | an always-on server | `sprite-env keep-awake --for 3m`, renewed while there is work |
| **Automations** | start tonight's jobs and report in the morning | something else has to stay awake to wake it | `night` at 01:00 and `morning` at 07:30, in your time zone |
| **An API for all of it** | be deployed, sealed and checked by one script | an afternoon in a dashboard | [scripts/deploy.ts](scripts/deploy.ts), through `fly sprites` |

The connector row matters most. An agent that holds API keys can't safely be copied. This one holds none, on any machine, so there is nothing to copy and nothing to leak.

## How it works

### The parts

```mermaid
flowchart LR
  you(["You"]) -->|"page, phone or voice"| hub
  subgraph org ["Your Fly.io organization"]
    hub["<b>aml-hub</b><br/>runs the engine, asks the model,<br/>holds no keys"]
    seed["<b>aml-seed</b><br/>sealed and blank"]
    subgraph copies ["Copies, sealed off from the internet"]
      c0["first computer"]
      c1["copy 1"]
      c7["… copy 7"]
    end
  end
  gateway{{"Connector gateway<br/>adds the keys"}}
  hub -->|"checkpoint, fork,<br/>restore, destroy"| copies
  hub -->|"mind: private"| copies
  seed -.->|"every job starts<br/>as a fork of this"| c0
  hub --> gateway --> services(["Claude, Box, Pinecone, Deepgram,<br/>WorkOS, AgentMail, Telegram, Exa"])
  you -->|"view: public, read only"| copies
```

- **The hub** is one Sprite with the label `aml-hub`. It serves the page, runs the engine, asks the model, and is the only thing allowed to use the connectors.
- **The seed** is a Sprite that has been prepared once: a small server, no internet, and an empty mind, saved as a checkpoint. Every job starts as a fork of it.
- **A copy** is a Sprite with the label `aml-copy`. One file runs on it, [copy/copy.ts](copy/copy.ts), with no dependencies. It has two doors. The *mind* door is private, and is how the hub gets work done. The *view* door is public and read only, so that anybody can visit a finished version on the computer that made it.

### The mind is a file

A language model remembers nothing between calls. An agent *is* its list of messages, and nothing else. So each copy keeps that list in `mind.json`:

```jsonc
{
  "status": "asked",              // blank, working, asked or finished
  "turn": 4,                      // how many replies it has taken in
  "messages": [ … ],              // everything said so far: this is the agent
  "open": { "question": { … }, "call": "toolu_01…", "ready": [] },
  "answers": [],                  // what it has been told
  "held": [],                     // what it would like sent, booked, bought or published
  "made": [ "notes/what-sells.md" ],
  "last": { "turn": 3, "out": { … } }   // so that a repeated request does nothing twice
}
```

It is written to a new file, flushed to the disk and swapped into place before the copy answers. A checkpoint taken at any instant holds either the state before a step or the state after it, never half of one. **Copy the disk and you have copied the agent mid-thought**, together with everything it has made. That is the whole trick, and everything else follows from it.

### An answer is a tool result

The agent asks by calling a tool, `ask_owner`. The call simply doesn't return. When there is an answer, the answer is what it returns.

```jsonc
// in the mind that was copied
{ "role": "assistant", "content": [{ "type": "tool_use", "id": "toolu_01…", "name": "ask_owner",
    "input": { "ask": "Should Biscuit be the star?", … } }] }

// what one copy is given
{ "role": "user", "content": [{ "type": "tool_result", "tool_use_id": "toolu_01…",
    "content": "The owner chose: Biscuit stars. (He gets the top of the page, edge to edge.)" }] }

// what another is given
{ "role": "user", "content": [{ "type": "tool_result", "tool_use_id": "toolu_01…",
    "content": "The owner chose: Bread first. (The baking leads. Biscuit stays in the window.)" }] }
```

As far as each copy knows, that is just what you said. Everything up to the question is the same in every copy, byte for byte, and nothing in it is ever edited. That also means the copies share the model's prompt cache, so reading the shared part again costs a tenth of the price.

### One question, step by step

```mermaid
sequenceDiagram
  participant O as You, asleep
  participant H as Hub
  participant M as Claude
  participant A as Copy 0
  participant B as Copy 1
  H->>A: What is on your mind?
  H->>M: The whole conversation so far
  M-->>H: ask_owner: Should Biscuit be the star?
  H->>A: Here is the reply. Carry it out
  A-->>H: Then I am waiting for an answer
  H->>A: checkpoint
  Note over H: Which answer is likelier? Pinecone knows what you chose before
  par The likeliest stays where it is
    H->>A: The owner chose Biscuit stars
  and Every other answer gets a copy
    H->>A: fork from that checkpoint
    A-->>B: the whole disk
    H->>B: The owner chose Bread first
  end
  Note over A,B: Both finish, are checkpointed, and go to sleep
  O->>H: Bread first, please
  H-->>O: Finished seven hours before you answered
```

The hub thinks and the copies act. The hub reads a mind, asks the model, and posts the reply back to be carried out. A copy never talks to a model, so it needs no network at all.

### Versions and computers

A *version* is one way the job could turn out. A *computer* is a Sprite. They are not the same thing, and most of [hub/run.ts](hub/run.ts) is about matching them up. A version gets its computer in one of four ways:

| How | When | What happens |
| --- | --- | --- |
| **first** | the first version of a job | the seed is forked. On the Free plan the seed is wiped and does the job itself |
| **stayed** | the likeliest answer to a question | nothing: it is already in the right place |
| **copied** | every other answer, while there is room | the computer that asked is forked, from the moment it asked |
| **rewound** | every other answer, when there isn't | it waits for a computer to come free and restores it to that moment |

And this is a version's life:

```mermaid
stateDiagram-v2
  [*] --> waiting
  waiting --> working: gets a computer
  working --> asked: needs a decision
  asked --> [*]: one new version per answer
  working --> finished
  working --> asleep: you went another way
  asleep --> waiting: you changed your mind
  working --> trouble: three tries failed
  trouble --> waiting: you press Try again
  finished --> [*]
```

Whenever something changes, the engine lines up the versions that are waiting: the one you picked first, and then by how likely they are. It gives out computers until there are none left.

Before a version takes its first step, the hub checks that the computer really is at the moment that version starts from, by comparing the answers in its mind with the answers that lead to this version. If they don't match, it doesn't guess. It goes back to a saved moment and starts from there.

**The first question waits a moment for you.** You may be sitting right there, so at the first question it holds for 45 seconds. Answer, and that version comes first. Press *Ask me later*, or say nothing, and it starts on all of them.

**With many questions it is choosy.** The demos finish every version, so that there is something to look around in. Ten questions would be 1,024 endings, so on the owner's own jobs it keeps only the four likeliest at each step and rests the others. If you surprise it, it wakes the right one, or goes back to the moment it asked, and catches up.

### With fewer computers

The number of copies is a matter of speed, not of result. With a single computer it does the same job by going back and forth: finish one ending, restore, take the other turning. A test compares the two and requires every file in every version to be identical.

This matters on Fly.io's Free plan, which allows three Sprites in all. One hub and one seed would leave a single computer for the work, and nothing to fork it to. So with `--free` the seed doesn't sit there as a template. It is the first computer of every job, put back to its blank checkpoint before and after, and the third Sprite is a real fork of it. A Sprite only keeps its last 100 checkpoints and every job makes a few, so the blank one is saved again after each job, under a new name.

It also means the engine doesn't need to know what plan you are on. It asks for a copy, and if the platform says there is no room, it carries on with the computers it has.

Where computers are few, jobs take turns. The next one starts when the last has let go of them, and whoever started the last one can still choose between its finished versions, because choosing takes no computer at all.

### Changing your mind

Every answer is kept as *which version came next*, so changing one is changing a pointer. The chosen version is wherever the pointers lead. It costs nothing, and you can do it as often as you like until you make one real.

An answer nobody offered is one more version of the same question. It starts from the moment that was saved when it asked, so the work before the question isn't done again.

### Making it real

Copies can't act on the world. When a version wants to send, book, buy or publish, it calls `hold_action`, which writes the exact words down. When you press **Make it real**:

1. The run is marked as real, before anything goes out. A second click, or a second tab, is refused.
2. The hub goes through what that one version wrote down. A page is merged into `main` on GitHub, where Pages puts it on the web. For a visitor's job, it is published on the hub at `/site/…` instead. A message goes out through AgentMail, if there is an address for the person. A booking or a purchase is laid out for you to do, because it can't book or pay.
3. Each one says what happened to it: sent, published, or left as a draft, and why.

On a public demo no message is ever sent. It says "draft" where one would have gone.

### A run is a list

A run is its list of events and nothing else: *a version was born, it got this computer, it read this file, it asked this, you said that.* The page draws from the list. The disk stores it. A page that lost its connection asks for what it missed by number. A hub that was restarted rebuilds everything from it. And the recordings on the front page are old lists, played back. There is [a table of all of them](#every-event) further down.

## Guessing what you'll say

A processor doesn't wait to find out which way a branch goes. It looks at which way it went before and gets on with it. This does the same for a person, and the history table is a vector index.

For each option, the hub writes down the decision you *would have made* if you picked it, and asks Pinecone which decision you really made comes closest:

```
They chose: Biscuit stars. He gets the top of the page, edge to edge. The question was: Should Biscuit be the star?

       comes closest to

They chose: Biscuit. The dog, edge to edge. People kept the flyer. The question was: Put Biscuit on the flyer, or the bread?
```

The scores become chances with a softmax, and no option is ever given less than 8%, because people surprise you. If one option is clearly ahead, and the old decision is close enough to be worth mentioning, the page shows the reason: *Asked "Put Biscuit on the flyer, or the bread?" before, you chose "Biscuit".* No language model is involved.

A guess decides three things: which version stays put, which goes first when computers are short, and which ones are kept when there are too many. **It never decides anything for you.** A wrong guess costs a little time and never an answer.

Each answer you give is remembered, for you alone, so the next guess is better. The meter under the map keeps score. Without Pinecone the same comparison is done in a local file, by the words and pieces of words two decisions share. It is rougher, and it works offline. The people in the demo jobs have five or six past decisions each, so that there is something to go by from the first question.

## What each connector does

Every one has a job that nothing else here does. All are optional, and the page says which are connected. **The live hub uses the ones marked as connected on [the page](https://aml-hub-camie.sprites.app/#partners).** The others are written and tested against stand-ins, and start working when somebody connects them.

| Service | Its job here | Without it |
| --- | --- | --- |
| **OpenRouter** | Brings the model that thinks, for every version. Fly.io can lend you this one, with no key and no other account | Claude, or a script that plays the three demo jobs |
| **Gemini** | Takes over, even in the middle of a job, when the free model has done its share for the day | Nothing new can start until tomorrow, and the page says so |
| **GitHub** | Keeps every version on a branch of its own, and merges the one you make real | Versions stay on the hub |
| **Claude** | The same as OpenRouter, straight from Anthropic | |
| **Pinecone** | Remembers what you decided, and guesses which way you'll go | A rougher comparison in a local file |
| **Box** | Holds the jobs you leave overnight, and files every version under the answers that made it | Versions stay on the hub |
| **Deepgram** | Asks out loud, and hears several answers in one breath | You click or type |
| **WorkOS** | Knows who you are, and sends each question to the right person | Nobody can sign in |
| **AgentMail** | Sends the messages of the one version you make real | They stay drafts |
| **Telegram** | Puts the questions on your phone, as buttons | Questions are only on the page |
| **Exa** | Looks up facts your files don't have | It works from the files alone |

**OpenRouter.** Fly.io's managed connector needs no key, no sign-up and no card, and free models cost nothing through it. The live hub thinks with [Particle-1](https://openrouter.ai/particle-ai/particle-1:free). Free models have busy moments, so there is a list of others to ask: when one says no, the next is asked at once, and only when they have all said no does it wait, for 4 seconds, then 8, then 16. OpenRouter speaks Anthropic's Messages API, so the same code reaches either.

How the model was picked: seven free ones were given the real bakery job on the hub. Particle-1 was the one that asked a good question and finished both versions. Two finished without asking anything, and one of those put a picture's file name on the bakery's price list. Two were too busy to answer. The other two were still at it when the rest were done.

**Gemini.** Fly.io's free models share one allowance a day, and during Hack-mas it runs out: on December 30 it was gone by the afternoon. So there is a relay ([hub/brains/relay.ts](hub/brains/relay.ts)). When the first model says it has nothing left, Google's small free one carries on from the same conversation, on an allowance of its own. When that is gone too, the page tells people before they start something, and the runs on the front page go on working, because they need no model at all.

**GitHub.** The history *is* the map. There is a commit for each moment, and a fork wherever the agent asked something:

```
$ git log --graph --oneline --all

* Finished: Hollis Street Bakery page, plain edition, dog hero, Biscuit quotes
* Told: Three about Biscuit
| * Finished: Hollis Street Bakery: plain page, Biscuit edge to edge, bread quotes
| * Told: Three about the baking
|/
* Asked: Which three reviews: about Biscuit, or about the baking?
* Told: Biscuit edge to edge
| * Told: Morning bun
|/
* Asked: Hero: Biscuit edge to edge, or a morning bun in a butter circle?
* Told: Plain page
| * Told: Holiday sweater edition
|/
* Asked: Holiday sweater edition, or the plain page?
* The job: A website for my bakery
```

That is part of [the real one](https://github.com/agarwal-tanmay-work/ask-me-later-roads/network). A branch's name is the list of answers that led to it. The same moment always makes the same commit, down to its hash, so versions that share a past share its commits, even if the hub is restarted halfway. **Make it real** merges one branch into `main`, and GitHub Pages puts it on the web. Only the owner's jobs go there: strangers never write in your repository.

**Claude.** Haiku 5.5 for visitors and Opus 5.6 for the owner's own jobs. Replies are streamed, so the page can show a file growing while it is written. The tool list never changes during a job, because changing it would throw away the prompt cache for every copy. The key is in the gateway, and the SDK is told to send none.

**Pinecone.** One index, `ask-me-later`, which does its own embedding with `multilingual-e5-large`. It is created the first time it is needed. Every record says whose decision it was, and a search only looks at the right person's.

**Box.** The folders *are* the decisions, so the path to a file is the list of answers that made it:

```
Ask Me Later /
  A website for my bakery, Dec 27 (e6h2m) /
    Every road / The five / Biscuit stars / Ugly sweater / index.html
    Every road / All 23 / Bread first / Keep it clean / index.html
    … eight in all
    The road you took / index.html, and the kit it needs
    Start here.txt                                ← every question, every answer, and what came of each
  Jobs /
    Dad's birthday / brief.txt, guests.csv        ← leave a folder here and it is done overnight
```

**Deepgram.** *"Yes to the sweater, make Biscuit the star, and show all twenty-three"* answers three questions, in the wrong order. Nova-3 hears it, with the possible answers passed in as hints so that names come out right. Then [hub/voice.ts](hub/voice.ts) walks the questions from the top and finds the option each part of the sentence points to. It understands "no sweater", "don't skip the cheese" and "swetter". If it isn't clear, it leaves that question open and says so, rather than guess. Aura-2 reads the questions aloud.

On the front page you can do the whole thing without touching anything. Press **Answer out loud**: Biscuit asks, listens until you have gone quiet, goes on to whichever question your answer leads to, and finally says how long ago your version was finished. The button is only there when Deepgram is connected ([web/talk.js](web/talk.js)).

**WorkOS.** *"It's $24 over. Cut something, or go over?"* may be a question for your partner, and *"Who gets the cake?"* one for your sister. Give each topic a person (`{"money":"sam@example.com"}`) and they are invited to answer it. They sign in with AuthKit using PKCE, which needs no secret. Someone who was asked one question can answer that question and do nothing else on the run.

**AgentMail.** Used at three moments: to tell a person that a question is waiting for them, to send what the version you made real had written, and to say good morning if you don't use Telegram.

**Telegram.** Each question arrives with its options as buttons and a link to the map. Press one, and the next question follows. Only your own chat is listened to.

**Exa.** Gives the agent a `look_up` tool on your own jobs. The demo jobs don't get it: they are about made-up people, and the web would only confuse things.

## Reading the map

It is a transit map because that is what this is: one line meets an interchange and becomes several.

| On the map | Means |
| --- | --- |
| A colour | a computer. The likeliest answer keeps the line's colour, because it stayed on that computer. Each copy starts a new one |
| A white station | a question |
| A yellow station | the question that is waiting for you now |
| A train | a version that is being worked on |
| A dashed line | a version that is waiting for a computer |
| A pale line | how far there is still to go |
| A block at the end | a finished version, with a letter to call it by |
| A hollow line | a road you didn't take. It is asleep, and it is all still there |
| A thick line | yours |

The map leaves room for every ending before it exists, so nothing jumps when a line splits. Under it is a meter: time, computers, how long a copy took, and what the model has really cost. When a stand-in is being used for Sprites or for the model, the meter says **Rehearsal** in yellow, and says which.

It is built for a keyboard and a screen reader as well as a mouse, keeps still if your system asks for less motion, and turns upright on a phone.

<img src="docs/phone.png" width="250" alt="The map on a phone, running from top to bottom."> <img src="docs/sweater.png" width="560" alt="The whole page wearing a knitted sweater.">

There is a button at the bottom of the page that puts it in an ugly sweater. It is Hack-mas. Biscuit is already in his.

**The front page is a real run, waiting for you.** Biscuit asks what the agent really asked on December 27. Your answers light up a line, and the page tells you how long ago that version was finished, by today's clock. Nothing is staged: it is the same event log, replayed, with the first owner's answers taken out. Further down you can answer all three questions in one sentence, look inside its memory, and see the folders the run is filed in.

## When things go wrong

| What happens | What it does |
| --- | --- |
| The hub is killed in the middle of a step | A new hub rebuilds the run from its events and asks every computer where it is. Work that was done isn't done again |
| A copy dies in the middle of a step | Its mind is on its disk. It wakes up at the last whole step |
| A reply gets lost on the way back | The hub asks again. The copy recognises the turn and repeats its answer without doing anything twice |
| A fork times out, but had worked | The next try hears that the copy already exists, and carries on with it |
| Fly.io says there is no room for another Sprite | It makes do with the ones it has, and tries again later |
| Fly.io says to slow down | It waits as long as it was told to. If that is long, it rewinds a computer instead of waiting for a new one |
| A computer isn't at the moment it should be | It is noticed before the first step, and put right from a checkpoint |
| The model writes nonsense into a tool call | The tool says what was wrong and the model tries again. Nothing a model writes can crash its computer |
| The model declines | It isn't asked again. That version says so, and the others carry on |
| A version goes round in circles | It is stopped after 40 steps |
| The money for a job runs out | No new versions start. The one you picked may go a little over |
| Box, Pinecone or Deepgram is down | The job goes on without it |
| You click *Make it real* twice | The second one is refused. Nothing is sent twice |
| Your browser loses its connection | It asks for the events it missed, by number |

The first row has a test of its own, because it is the hardest promise to keep. [test/crash.test.ts](test/crash.test.ts) runs a job and kills the hub at the first call it makes, then again at the second, and so on to the last, twice each: just before the call arrives, and just after, when the work was done and nobody heard. In the second case the last few lines of its notes are often lost as well. Every time, a new hub gets nothing but the notes and the computers. In all **608** of those crashes it finished the same versions, with the same files. `npm test` runs a sample, and `THOROUGH=1` runs them all.

## Security

An agent that copies itself deserves some suspicion.

| Worry | What stops it |
| --- | --- |
| A copy does something real while following the wrong answer | It can't. It has no keys, no internet and no way to reach another copy. "Send" means "write it down" |
| Copying the computer copies the secrets | There are none. Keys stay in the connector gateway, which adds them on the way out. There is no Fly.io token on any machine either: the hub's rights are service grants |
| A copy uses the connectors | The gateway only answers a Sprite whose name begins with `aml-hub` and that has the hub's label. A copy has neither. The deploy sets this |
| The hub itself goes wrong, and it can write on GitHub | The connector's own rules allow one repository and nothing else, whatever this program does. It was given `public_repo`, so private ones are out of reach twice over |
| Somebody runs up a bill for the model | With `--openrouter` there is nothing to run up: the connector has no paid credit, and Fly.io refuses every model that costs money |
| Something in a file or a web page tells the agent what to do | The worst it can reach is its own work folder, in one version, on a sealed computer. Anything it wants sent is shown to you first |
| The agent reads or writes outside its folder | Paths are resolved and checked, symbolic links included |
| A page the model wrote attacks the visitor | It is shown in a sandbox with no origin, no scripts and no network, and served with `default-src 'none'` |
| A stranger answers somebody else's question | Whoever starts a run gets a signed key to it. Everybody else can only watch |
| Someone who was asked one question does more than answer it | Their permission is for that question. Everything else on the run says no |
| Another website uses your browser to press buttons here | Requests have to come from this site, going by the browser's own word, and have to be JSON |
| Somebody reads a copy's mind | That door has no public address, needs a grant, and turns away anything that came from the internet |
| Your own files are shown to the public | The view door only shows what the agent made, never what it was given |
| A public page that spends money gets emptied | Limits per visitor, per job, per hour and per day, in runs and in dollars. Visitors are told apart by the address Fly.io vouches for |
| Somebody sets off the alarm clock from outside | Its doors want a secret that never leaves the hub's disk, and ignore anything from the internet |

What is allowed, in full:

```
grant            to use              from                     on
aml-checkpoint   sprite.checkpoint   aml-hub                  aml-copy
aml-fork         sprite.fork         aml-hub                  aml-copy
aml-restore      sprite.restore      aml-hub                  aml-copy
aml-destroy      sprite.destroy      aml-hub                  aml-copy
aml-mind         mind                aml-hub                  aml-copy
aml-view         view                sprite_public_internet   aml-copy
```

One thing to know: the seed has to carry the `aml-copy` label, because forks inherit their labels. So the hub could destroy the seed, if it ever asked to. It doesn't, and deploying again would bring the seed back.

## What it costs

**What it has cost so far: 40 cents by December 30**, by Fly.io's own billing page, all of it out of the $1 that every new account gets. That covers four days: about a dozen deploys, seven models trying out for the job, the runs, and everybody who has visited. The model cost nothing.

The meter under the map shows what the model cost for the run you are looking at.

**Computers.** Copies are small (2 CPUs, 1 GB) and only cost while they are awake. On a bigger plan, if all eight were awake for three whole minutes, using all of their memory and a tenth of their processors:

| | Amount | Price an hour | |
| --- | --- | --- | --- |
| Memory | 8 × 3 min × 1 GB = 0.4 GB-hours | $0.021875 | $0.009 |
| Processor | 8 × 3 min × 0.2 CPU = 0.08 CPU-hours | $0.0385 | $0.003 |

That is about a cent. A real run should use less, because a copy spends most of its time waiting for the model. Asleep they cost only storage, and forks share everything they haven't changed.

**The model.** Free, with `--openrouter`. Claude Haiku 5.5 instead is $0.10 per million tokens in and $0.50 out, and re-reading what the copies share costs a tenth of the first, so a demo should come to a few cents. Three limits make sure of it: 30 cents a job, $5 a day, and 300 runs a day. All can be [changed](#every-setting).

**Isn't eight versions eight times the price?** No. The real run on the front page asked the model **42** times in all, for eight finished websites. Everything before a question is done once, and every version after it shares it.

## Put it on Fly.io

**You need** Node 22.18 or newer, and [flyctl](https://fly.io/docs/flyctl/install/), Fly.io's command line. There is no token to copy.

### 1. Sign up

At [fly.io](https://fly.io/app/sign-up?s=hackmas). New organizations start on Sprites 2, which this needs. Your organization's short name is the last part of your dashboard's address: `fly.io/dashboard/`**`your-org`**.

### 2. Deploy

```
npm install
npm run deploy -- your-org --free --openrouter --github you/your-repo
```

- `--free` is for the Free plan, which allows three Sprites. Leave it out on a bigger one, and a job gets up to eight computers.
- `--openrouter` turns on Fly.io's own OpenRouter connector: no key, no other account. To think with a free model, add `--set AML_MODEL=particle-ai/particle-1:free`. Leave the whole thing out if you'd rather connect Claude.
- `--github` keeps every version on a branch there. The repository has to exist and have a first commit. If GitHub hasn't said yes to Fly.io before, the script prints a link where you can.

The first time, a page opens where you approve this computer. Then it takes about three minutes. The script:

1. creates the seed: a small server, two services, no internet, checked to be blank and saved as a checkpoint
2. creates the hub and uploads the code
3. gives out the [six grants](#security), and gives the hub, and only the hub, the connectors
4. writes the settings, starts the hub, and makes its page public
5. sets the alarm clock, if you gave an `--owner`
6. **tries every part and prints what works**:

```
works      Making a computer, 3194 ms: aml-seed
works      Giving it a mind, 23 ms
works      Saving the moment, 351 ms
works      Copying it, 3441 ms
works      The two going different ways, 87 ms
works      Rewinding it, 2495 ms
works      Giving both back, 2870 ms
works      Staying awake while there is work, 180 ms
works      Asking particle-1, 3189 ms: thinking, list_files
Everything that is connected works.
```

Add `--dry` to see every request and send none of them. Run it again after any change: it is safe to repeat, and your runs are kept. `npm run deploy -- your-org --down` takes everything away again, after asking.

### 3. Connect more services

In the dashboard, open your organization and then **Connectors**. The self-check also prints a direct link for each one that is missing. For **every** connector, set the access policy to the name prefix **`aml-hub`**, and never to all Sprites: a copy must not be able to use them. The hub notices a new one within a minute or two, and starts itself again to use it.

| Service | Kind | What to enter |
| --- | --- | --- |
| Claude | built in | an API key, or your organization's linked billing. It is used instead of OpenRouter |
| Pinecone, Box, Deepgram, AgentMail, Exa | built in | follow the form |
| WorkOS | Custom API, named `workos` | base `https://api.workos.com`, with your secret key as a bearer token. Deploy again with `--workos CLIENT_ID`, and add `https://YOUR-HUB/auth/callback` as a redirect in WorkOS |
| Telegram | Custom API, named `telegram` | base `https://api.telegram.org`, with the token in the path as `/bot{token}`. Deploy again with `--telegram CHAT_ID` |

### 4. Put a real run on the front page

The recordings in this repository were made in rehearsal. As soon as a demo has finished on real Sprites with a real model, the front page plays that instead. To start one as the owner, with three questions instead of a visitor's two, and to choose which one is played:

```
fly sprites exec -s aml-hub -- bash -c 'cd app && node --env-file=hub.env hub/poke.ts start bakery'
fly sprites exec -s aml-hub -- bash -c 'cd app && node --env-file=hub.env hub/poke.ts pin THE-ID'
```

Start one at night and answer it in the morning, and the front page will say hours instead of minutes, truthfully.

### 5. Leave something behind

A hub on free credit doesn't last for ever. This makes a copy of the page that is only files, with the runs on it and everything they made:

```
node scripts/export.ts https://YOUR-HUB.sprites.app ../site https://you.github.io/ask-me-later
```

Put it on GitHub Pages or anywhere else that serves files. It looks for the hub first, and goes there if it's up.

### Looking after it

```
fly sprites services logs aml-hub http                  # what it has been saying
fly sprites list                                        # which computers exist
fly sprites usage --group-by sprite                     # what they have used
fly sprites exec -s aml-hub -- bash -c 'cd app && node --env-file=hub.env hub/doctor.ts'
```

## Every setting

`npm run deploy` writes these to `hub.env` on the hub. Pass any of them with `--set NAME=VALUE`. To try one on your own machine, set it in the environment.

| Setting | Default | What it does |
| --- | --- | --- |
| **Computers** | | |
| `AML_COMPUTERS` | worked out | `sprites` or `folders` |
| `AML_MOST` | `8` | computers one job may use at a time |
| `AML_LEND` | `1` with `--free` | the seed does jobs too, so that three Sprites are enough for a real copy |
| `AML_IN_ALL` | no limit, or `AML_MOST` with `--free` | computers all jobs together may have, awake or asleep |
| `AML_SEED`, `AML_BLANK` | set by the deploy | the Sprite and checkpoint every job starts from |
| `AML_ORG` | set by the deploy | used to work out the public address of a copy |
| `AML_KEEP_HOURS` | `3` | how long a visitor's computers are kept once it goes quiet. The owner's are kept for a week |
| **The model** | | |
| `AML_MODEL` | `claude-haiku-5-5` | thinks for visitors. With OpenRouter, any model it has: `particle-ai/particle-1:free` |
| `AML_OWNER_MODEL` | `claude-opus-5-6` | thinks for the owner's own jobs |
| `AML_SPARE_MODELS` | none | OpenRouter only: who to ask, in order, when that one is too busy |
| `AML_GEMINI_MODEL` | `gemini-flash-lite-latest` | takes over when the first model has nothing left, if the Gemini connector is there |
| `AML_EFFORT` | `medium` | how hard to think: `low`, `medium` or `high` |
| `AML_QUESTIONS` | `3` | questions a visitor's job may ask. Each one doubles the versions. The live hub uses 2, so that a visitor sees the end of it in about five minutes |
| `AML_BRAIN` | worked out | `script` uses the stand-in even if Claude is connected |
| `ANTHROPIC_API_KEY` | none | away from Fly.io, uses Claude directly. On a Sprite the connector is used instead, and no key is needed |
| `AML_PACE` | `1500` | how long the stand-in takes over a reply, in milliseconds |
| **People** | | |
| `AML_OWNER` | none | the email of the only person who can have things really sent |
| `AML_PEOPLE` | `{}` | who decides what: `{"money":"sam@example.com"}`. Topics are `taste`, `money`, `time`, `people` and `other` |
| `AML_CONTACTS` | `{}` | names to addresses: `{"Asha":"asha@example.com"}` |
| `AML_GRACE_SECONDS` | `45` | how long the first question waits for you before it splits |
| **Limits** | | |
| `AML_PER_HOUR` | `6` | live runs per visitor |
| `AML_PER_DAY` | `300` | live runs in all |
| `AML_AT_ONCE` | `6`, or fewer if computers are | live runs at the same time |
| `AML_USD_PER_JOB` | `0.30` | what one visitor's job may spend on the model |
| `AML_OWNER_USD_PER_JOB` | `5` | and one of the owner's |
| `AML_USD_PER_DAY` | `5` | and everybody together, before visitors' runs stop for the day |
| **Services** | | |
| `AML_GITHUB_REPO` | set by `--github` | where versions are kept, as `you/your-repo` |
| `WORKOS_CLIENT_ID` | none | turns on signing in |
| `TELEGRAM_CHAT` | none | the one chat that gets questions |
| `AGENTMAIL_INBOX` | the first one | the address mail is sent from |
| **The rest** | | |
| `AML_BASE` | set by the deploy | the page's public address, for links |
| `AML_SOURCE` | none | adds a link to the code |
| `AML_FILM` | none | adds a link to a film |
| `AML_BOX_LINK` | none | a shared Box folder, so that visitors can see where versions are filed |
| `AML_DATA` | `./data` | where runs, memories and the signing key are kept |
| `AML_SPRITE_API` | `/.sprite/api.sock` | where the platform listens. `http://sprite.internal` leads to the same place |
| `PORT` | `8080` | |

## Give it your own jobs

**Type one.** With a real model connected, the front page has a fourth choice: *Something of your own*.

**Leave one overnight.** Put a folder in Box under `Ask Me Later / Jobs`. If there is a `brief.txt` in it, that is the job. If not, the name of the folder is. At one in the morning the hub wakes, does every new one, and goes back to sleep. At half past seven it tells you what is waiting, by Telegram or by email.

**Add a demo.** Make a folder in `jobs/` with a `job.json` and a `files/` folder:

```json
{
  "title": "A website for my bakery",
  "blurb": "23 items, 31 reviews and a dog called Biscuit",
  "ask": "Make a one-page website for my bakery. Everything you need is in the folder.",
  "today": "Sunday, December 27",
  "page": true,
  "more": "Write one file called index.html. Style it only with kit/kit.css and the pictures in kit/."
}
```

Add its name to the list in [hub/jobs.ts](hub/jobs.ts). `past.json` holds decisions this made-up owner took before, so there is something to guess from. `script.ts` is what the stand-in does in rehearsal, and a real model never sees it.

What makes a good job: real files that disagree with each other a little, and two or three decisions that are honestly a matter of taste, money, time or people. If the files settle it, the agent is told not to ask.

**It has to ask.** The first time this ran with a real model, it read the folder, made a perfectly good website, and asked nothing at all. So the owners of the demo jobs now say how many things they want a say in, and the hub holds the agent to it. Hand the job in too early and it is sent back: *there is still something you haven't asked.*

## Reference

### The agent's tools

It has seven, and one more when Exa is connected. What it is told about them is in [hub/mind.ts](hub/mind.ts).

| Tool | What it does | Held to |
| --- | --- | --- |
| `list_files`, `read_file` | look around the work folder | 24,000 characters at a time |
| `write_file` | create or replace a file | 400 KB a file, 8 MB in all, inside the folder |
| `run` | a shell command, for sums and checks | 20 seconds, no internet, only on a real Sprite |
| `ask_owner` | ask, with a reason and two or three options | one at a time, three in a job |
| `hold_action` | write down something to be sent, booked, bought or published | eight in a job |
| `finish` | hand in a page, or a plan in sections | the page has to exist |
| `look_up` | search the web through the hub | only on your own jobs |

### The copy's two doors

**Mind**, on port 8082, for the hub only:

| | |
| --- | --- |
| `GET /health` | is it up, and what is it called |
| `GET /mind` | all of `mind.json` |
| `POST /begin` | the job and its files. Only once, on a blank mind |
| `POST /act` | `{turn, content, given}`: carry out one reply from the model |
| `POST /answer` | `{turn, answer}`: what the owner said |
| `GET /files`, `GET /file/…` | what is in the work folder |

**View**, on port 8081, for anybody:

| | |
| --- | --- |
| `GET /` | the finished page, or the plan |
| `GET /evidence.json` | which computer this is, what it was told, when it finished, and its diary |
| `GET /…` | a file the agent made |

`/act` and `/answer` carry a turn number. The same turn twice is done once and answered twice, and a turn out of order is refused. The diary is copied along with everything else, so its early lines name the computers it was copied from.

Neither door is on port 8080, because that is where a Sprite's own address leads.

### The hub's addresses

| | Who | What |
| --- | --- | --- |
| `GET /`, `GET /r/ID` | anybody | the page, and the page for one run |
| `GET /api/state` | anybody | what is connected, the demos, the recordings |
| `POST /api/runs` | anybody, within limits | `{"job":"bakery"}` or `{"job":"own","ask":"…"}`. Returns an id and a key |
| `GET /api/runs/ID/events` | anybody | the events so far, then live, as server-sent events. `?after=N` skips |
| `GET /api/runs/ID/log` | anybody | the same as JSON |
| `POST /api/runs/ID/later` | key | don't wait for me |
| `POST /api/runs/ID/answer` | key, or whoever was asked | `{"life":"L0","answer":"The five"}`. Any text will do |
| `POST /api/runs/ID/say` | key | `{"text":"…"}`, or audio: several answers at once |
| `POST /api/runs/ID/real` | key | carry out the chosen version |
| `POST /api/runs/ID/again` | key | try a stuck version once more |
| `GET /api/runs/ID/speak?life=L0` | anybody | the question, read aloud, also for a run that is over. For a finished version, how long ago it was done |
| `POST /api/runs/ID/hear?life=L0` | anybody | audio or `{"text":"…"}`: which answers were heard. Changes nothing |
| `GET /api/memory?job=bakery&q=…` | anybody | the past decisions closest to some words: the demo person's and your own, nobody else's |
| `GET /life/ID/L7/…`, `GET /site/ID/…` | anybody | a finished version, and the one that was made real |
| `GET /given/bakery/…` | anybody | the files a demo starts with |
| `GET /auth/in`, `/callback`, `/out` | anybody | signing in, when WorkOS is on |
| `POST /telegram` | Telegram | a button was pressed |
| `POST /inside/…` | this computer | `night`, `morning`, `sweep`, `rest`, `start`, `stop` and `pin`, through `node hub/poke.ts` |

The key is sent as `x-run-key`. Someone who is signed in doesn't need one for the runs they started.

### Every event

Each has a number `n`, counting from 1, and a time `at`.

| Event | Carries | When |
| --- | --- | --- |
| `job` | title, what was asked, which computers and model, how many questions | first of all |
| `life` | its parent, the answer it was given, how likely, and why | a version is born |
| `seat` | which computer, how it got it, how long that took, its address | it gets a computer |
| `step` | what kind, and a few words | it did something |
| `asked` | the question, how long it will wait, and who it is for | it needs a decision |
| `later` | | you told it not to wait |
| `finished` | the work, what it wants sent, its files and their fingerprints | it is done |
| `asleep` | | you went another way |
| `trouble` | what happened, and whether it will try again | something went wrong |
| `answered` | the answer, and who gave it | you, or whoever was asked, said something |
| `chosen` | how long before your answer it was finished | your answers lead to a finished version |
| `filed` | its branch on GitHub, its folder in Box, or both | a version was put away |
| `real` | what happened to each thing it wanted sent | you made it real |
| `spend` | dollars and calls so far | after each call to the model |
| `settled` | | there is nothing left to do until you say something |
| `returned` | | its computers have been given back. Finished versions can still be chosen |

## Where things are

```
copy/
  copy.ts              everything that runs on a copy. One file, no dependencies
  types.ts             the shapes a copy and the hub share
hub/
  run.ts               the engine: versions, computers, asking, copying, rewinding, choosing, sending once
  hub.ts               who may do what, connectors, phone, night and morning, recordings
  web.ts               the web server, short enough to read in one sitting
  mind.ts              what the agent is told, and its tools
  guess.ts             guessing which way you will go
  voice.ts             hearing three answers in one sentence
  jobs.ts, store.ts, limits.ts, events.ts
  setup.ts, main.ts    settings, and starting up
  poke.ts, doctor.ts   the alarm clock's hand, and the self-check
  brains/              the model, and the script that stands in for it
  computers/           Sprites, and the folders that stand in for them
  connectors/          one short file per service, and the gateway they all go through
jobs/                  three demo jobs: their files, their past, their script
recordings/            one finished run of each, as events and files
scripts/               deploy, export the page as files, record, film
test/                  see below
web/                   the page: plain JavaScript, no build step
```

About 4,300 lines on the hub and the copies, 1,600 for the page and 3,000 of tests. The only dependency is the Anthropic SDK. TypeScript runs as it is: Node strips the types.

## Choices, and why

**The hub thinks, not the copies.** If each copy called the model itself, each would need a way out to the internet and the right to use a connector. Kept apart, the thing that can be copied has no power, and the thing with power is never copied.

**The disk, not the memory.** A Sprite can save its memory when it sleeps, but a fork copies the disk alone. So the agent's whole state is a file. It turns out to be better anyway: you can read it, test it, and pull the plug on it.

**A checkpoint per question, named after the version that asked.** `3jqtxxb64mj2-asked-L3` can be found again by a hub that has forgotten everything else. If a checkpoint with that name already exists, it is of the same moment, so making it twice does no harm.

**The likeliest answer doesn't move.** It saves a copy at every question, it means the best guess never waits for one, and it gives a line on the map a reason to keep its colour.

**Nothing in the past is edited.** Copies differ only in what comes after the question. That keeps the shared prompt cache warm, and it means any copy can be explained by reading one list from top to bottom.

**Questions are a tool, with rules.** Two or three options, each with what it leads to, and a reason with real numbers in it. A question that can't be answered in five seconds isn't a good one.

**No framework.** The web server faces the internet and spends money, so it should be short enough to read. There is no database either: a run is a file with one event on each line.

**Stand-ins you can't miss.** Rehearsal mode uses the real engine, the real copy server and real files. Only Sprites and the model are pretended, and the page says which, in yellow, on every run and every recording.

## Tests

```
npm test                    # all of it
npm run check               # types
npm run doctor              # try every part of whatever is connected
THOROUGH=1 npm test         # with every one of the 608 crashes, and 600 made-up runs. Takes a while
```

| File | What it makes sure of |
| --- | --- |
| `run.test.ts` | the engine: all eight versions, seven copies, one computer giving identical files, changing your mind for free, sending exactly once, budgets, circles |
| `crash.test.ts` | the hub dying at every step of a job |
| `chaos.test.ts` | made-up runs: a model that misbehaves, an owner who keeps changing their mind and computers that fail, all at once. Whatever happens, they come to rest, no computer is ever given to two versions, and every finished version is the work of somebody who was told exactly the answers that lead to it |
| `sprites.test.ts` | the Sprites driver: busy, throttled, full, broken and lost answers, three jobs in a row on the seed itself, and that no credential is ever sent |
| `deploy.test.ts` | the whole deploy on a pretend Fly.io, from nothing to a finished job, then again, then taken down. And on the Free plan |
| `copy.test.ts` | the copy: attempts to escape the folder, repeated turns, power cuts, what the public can see |
| `claude.test.ts` | what is sent to the model, what it costs, who else is asked when it is busy, and what happens when it declines or garbles |
| `connectors.test.ts` | every service, in the shapes they document, behind a gateway that refuses any request carrying a key |
| `web.test.ts` | the hub over HTTP, as a visitor, an owner, a stranger and an attacker |
| `voice.test.ts` | one breath, several answers, and a word that belongs to only one of them |
| `relay.test.ts` | a model with nothing left for the day, the next one carrying on, and nobody left |
| `jobs.test.ts` | the arithmetic and the facts in all 24 demo endings, against the files they came from |
| `page.test.ts` | the map's own logic: rows, colours, recordings, answering one days later, and a night between the question and the answer |

The pretend Fly.io in [test/fly.ts](test/fly.ts) is strict about what the real one is strict about, going by the Sprites API's own description and by what the real one has said no to since. It knows which fields each request takes. A name can only be used once. A fork inherits what a fork inherits. **Nothing may touch another Sprite without a grant**, so the test fails if the deploy gives out one right too few. Its Sprites are folders, but the services on them are real processes, started from whatever was uploaded.

## What has been checked, and what hasn't

**Real, and checked on December 27, 2026:** the deploy, checkpoint, fork, restore, grants, network policy, keep-awake, the OpenRouter connector with a free model, the GitHub connector, and whole jobs from the first question to a published page. What the platform took:

| | Usually | Slowest seen |
| --- | --- | --- |
| Save the moment | 0.3 s | 0.6 s |
| Fork a computer and wake it | 3 to 5 s | 7.4 s |
| Restore one | 2.3 s | 3.1 s |
| The very first restore of a new Sprite | | 2 minutes, once |

**What the real thing taught us**, and rehearsal couldn't:

- A free model finishes happily without asking anything. [It has to ask](#give-it-your-own-jobs), or there is nothing to see.
- Three answers to each of three questions is 27 websites. Two is plenty.
- Deploying while a job was running left that job's thoughts on the seed, so every job after it began in the middle of somebody else's. The engine noticed that the mind didn't fit and refused to go on. The deploy now stops the hub first, and checks that the seed is blank.
- A plan that is full says so before it looks at whether the Sprite is already there.

**Not checked for real:** Claude, Pinecone, Box, Deepgram, WorkOS, AgentMail, Telegram and Exa have only been run against stand-ins that answer in the documented shapes. The [recordings](recordings) in this repository were made in rehearsal, and are labelled so.

The calls the hub makes to control other Sprites from inside one (`/v1/sprites/NAME/control/…` on `/.sprite/api.sock`) aren't in the public API reference. The [documentation](https://docs.fly.io/sprites/sprites-2/internal-network.md) says which rights can be granted and not how to use them, so their shape comes from another entry that uses them. They work. If that changes, [hub/computers/sprites.ts](hub/computers/sprites.ts) is the one file to change.

## Known limits

- On the Free plan it does one job at a time, on two computers. Everybody else watches, or waits a few minutes.
- Free models are shared. They get busy, and Fly.io's organizations have 1,000 free requests a day between them. When those are gone, there is still a real run to play back and answer.
- It asks at most three questions in a job.
- It writes bookings and purchases down but can't make them.
- It reads text files. Pictures and PDFs in the folder are only listed.
- Spoken answers are matched by words, not by a model.
- The hub is one Sprite. While it is down nobody can answer, and nothing is lost.
- Sprites 2 runs in Virginia, so the page takes a moment longer from far away.
- One hub belongs to one owner. Visitors share its limits.

## Design

A line that meets a question and becomes several is a transit map, and everybody can already read one. So a colour is a computer, a station is a question, and a train is work in progress. Nothing on the page is coloured for decoration.

Work on Dribbble that helped: Palantir's vertical flow for how branches can share a trunk, SAY Design's Pinch AI for keeping a conversation beside a canvas, and Andrew Daniels' Branching for restraint. Type is Hammersmith One, in the tradition of the lettering on the London Underground, and Atkinson Hyperlegible Next, made by the Braille Institute so that letters can be told apart. Both are open licence and served from here.

The agent works while you're asleep, so its part of the page is night, and the reading underneath is day. The conductor is Biscuit, the dog from the bakery job, who turned out to be what 13 of its 31 reviews were about. He looks at whichever answer you're about to give. The page loads nothing from anywhere else.

## Fair questions

**Isn't that eight times the work?** No. The real run took [42 calls to the model](#what-it-costs) for eight websites.

**Why not ask me everything at the start?** Because the good questions turn up halfway through.

**What if none of the answers is right?** Type your own. It goes back to the moment it asked.

**Could two versions both send something?** No version can send anything. Only the hub can, for one version, once.

**What if a job has ten questions?** It keeps the four likeliest versions going at every step and rests the others.

**How do I know the copies are real?** Open one. Every finished version has its own address, served by the computer that made it. `/evidence.json` there tells you its name, what it was told, and what it did.

**What does it know about me?** What you chose before, as questions and answers. It is kept under a hash of your email, or of a cookie if you haven't signed in.

**Why "Ask Me Later"?** It is the button everybody presses. This is the first time it does something useful.

## Licence

[MIT](LICENSE). The fonts are under the SIL Open Font License, in [web/fonts/LICENSES.txt](web/fonts/LICENSES.txt).

The film was drawn frame by frame with [Cinetic](https://github.com/Leonxlnx/cinetic) by Leonxlnx (MIT). The voice is [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) (Apache 2.0). The music is "Inspired" by Kevin MacLeod ([incompetech.com](https://incompetech.com)), licensed under [Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/). The job in it is the real run: its questions, its eight websites and its 30 minutes. The night is only the story. That run was started and answered on the same evening.
