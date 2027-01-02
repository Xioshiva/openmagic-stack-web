# OpenMagic Stack: browser interface

A small web page to play test games against one or more bots, or with other people, with the rules engine
[OpenMagic Stack](https://github.com/Xioshiva/openmagic-stack). Plain JavaScript and CSS, no
dependencies. It uses the engine only through the JSON messages in
[engine/docs/SESSION.md](https://github.com/Xioshiva/openmagic-stack/blob/main/docs/SESSION.md),
so it is also an example of how to build your own.

> Unofficial fan project, not affiliated with Wizards of the Coast. See [NOTICE.md](NOTICE.md).

You need Rust, and wasm-bindgen in the version that `engine/crates/wasm/build.sh` explains at its top.

```sh
git clone --recurse-submodules https://github.com/Xioshiva/openmagic-stack-web
cd openmagic-stack-web
engine/crates/wasm/build.sh web
python3 -m http.server 8000
```

Then open http://localhost:8000. Any web server works.

`./bundle.sh game.html` makes one HTML file with everything in it, which opens
by double-click. It needs Node.

## Playing

The table is arranged like the one in [Cockatrice](https://cockatrice.github.io).
The engine enforces the rules, so you never move cards or count life yourself.

- **Play a first game with help** on the start page is for people who don't know the game yet. It explains every
  step when it comes up.
- **Something different each time** among the bot's decks gives every opponent another one of the ready-made decks
  in each game. **Who begins** under More choices is up to chance, unless you want it otherwise.
- Cards with a yellow border can be used now. Click one, or drag it from your hand
  to the table. If there is more than one way to use it, a menu opens. A right click
  always shows the menu.
- The bar on the left shows the step of the turn. Click a later step to go on to it,
  or the arrow to go on to the next turn.
- To attack, click the creatures that should attack, then the button. **Attack with all** picks everybody.
  If there is more than one player or planeswalker to attack, click whom, or choose in the menu. Blocks work
  the same way: first your creature, then the attacker. Until you press the button nothing has happened,
  and a second click takes a creature back. **Undo** takes back the last one, and with several opponents
  **All at Bot 2** sends everybody against one of them.
- In a fight, the page says how it would end if nobody did anything else: the damage, the life after it, and on the
  creatures **Dies**, **May die** or **At risk**, which is for attackers that a block could kill. The engine works this
  out from what everybody can see. It knows nothing of the cards in other hands, and says so if a trigger could change it.
- If the same trigger is on the stack several times, **Let all 4 resolve** goes through them, and stops when something
  else comes up.
- While you choose a target, everything that can't be one is darker. Power and toughness are green where they are better
  than on the printed card, and red where they are worse or the creature is damaged.
- Many equal cards lie on a pile, with their number on it.
- Click a graveyard, exile pile or command zone to look through it.
- A card that can be cast in another way, or as another face, asks which one you want and
  shows what it costs. Point at a card with two sides to see the other one too.
- **Format** sets the rules for decks, such as Commander, Standard or Modern, with their sets and ban lists. The
  ready-made decks are those that the format allows. In **Casual**, every card is allowed.
- **My own list** takes a deck list as other programs and websites write it, with set codes, foil marks and
  categories. Below the field, the page says what it read. In formats with a commander, choose there which card
  of your list leads the deck. It can't load a deck from a link, because browsers
  let a page read other websites only if those allow it.
- **Find cards** looks through all cards by words, colours, type, cost and format, and puts them into the deck.
  In formats with a commander it can show only those that fit yours. It looks at the texts of the engine, which
  say "draw 2" where a printed card says "draw two cards"; it understands common words of both.
- After a mulligan, **Keep this hand** lets you choose the cards for the bottom of your library. Click one again to
  take it back. Nothing is final before **End mulligan**, and with **Back** you can still take another mulligan.
- **Match** makes it a best of three against one opponent, in formats with sideboards. After each
  game, **Change my deck** opens your main deck and your sideboard side by side, and a click moves a card from one to
  the other. The loser says who begins the next game. Bots keep their decks. Write your sideboard below the word
  "Sideboard" in your list, or add cards to it with **Find cards**.
- Damage for several creatures, or for the player behind them, comes shared out the way most players would do
  it. **Deal damage** takes that, and **Change** moves it about, as far as the rules allow.
- When you scry or surveil, or put several cards back into a library, drag the cards into the
  order you like, or down to the bottom or the graveyard, and confirm once. The buttons under
  the cards do the same, and so do the arrow keys.
- Point at a card to read it. Space presses the main button.
- The rules give you a chance to act at every step. Under Options, **Ask me** sets how often the
  page stops for that. "At useful moments" stops when you can use something: in your main
  phases, at the end of the opponent's turn, when the opponent uses something you can
  answer, and at every step of a fight, also before anybody attacks and before blocks. The button
  says what comes next. If nobody attacks, it only stops at the beginning of combat.
  Choose "at every step" to test the timing rules.
- **Stops** are steps where the game always waits for you. Click the marks next to a step on
  the bar, one for your own turns and one for your opponents'. A stop also interrupts skipping,
  and when you act, attack or block there, the skipping ends.
  The browser remembers your stops and the other options for the next game.
- **Don't ask for** a card, in the turns of others, ends the stops for its abilities, until something aims at
  you. When an optional effect asks again, **Always yes** and **Always no** answer it for the rest of the game.
  **Ask me about everything again** under Options takes all of that back.
- You end your turn yourself, with **End turn** or the arrow. If you would rather have the page go on when
  there is nothing left to use, turn off **Wait for “End turn” in my turns** under Options.
- When others take life, creatures or cards from you and you could not answer, the game stops and says what it was,
  until you press **Go on**. An option switches that off. A game on a server does not stop for this.
- Spells and abilities that wait to happen lie on the stack, in the panel on the right. The one with the
  number 1 happens next, and below each stands whose it is.
- The small handle at the edge of that panel folds it away, which gives the table more room. Then a card shows
  over the table while you point at it, and so does the stack.
- On a phone, upright or on its side, everybody's life, the question and your hand stay on the screen. Tap a
  card to use it, and hold it to read it. Of several opponents, one shows their cards: tap a name for another.
  The log, the options and the stops open with the buttons **☰** and **Stops**.
- At the beginning of your turn, the panel on the right lists what everybody did since your last one.
- What a card has gained beyond its print, such as indestructible until the end of the turn, stands on it in green.
  Beside the large card it says **Now: …** and **Now without: …**
- While an ability asks for a target, and while it waits on the stack, its own words stand on a card, without the
  rest of the text. Point at the card on the table to read all of it. Once modes are chosen, only those stand there,
  and for a spell on the stack the page says which ones they are.
- Under the picture of a card stands what its keywords and other words of the game mean. When you know them
  all, turn off **Explain the words on cards** under Options.
- **Sounds** under Options are short signs that it is your turn, that somebody attacks, or that you lose life.
- With **Full control** on (key F), the game asks you at every chance to act and passes nothing for you.
  Only **Pay mana for me** still works. It is off when a game starts.
- The page taps your lands for what you cast. Point at a card, or drag it, to see in green which ones. To choose one
  yourself, click it first: it is tapped at once, or asks if it has several uses. **Take back** untaps it. Turn off
  **Pay mana for me** to always choose yourself.
- A commander leaves the command zone only after a question, which also names its price.
- The browser keeps your game against bots after each choice. When you open the page again, the start screen
  offers to **Go on**. It also remembers what you chose there. A game can only go on with the version of the
  rules that it began with.
- **Concede** asks first. After a game, the page says who won, why, and how everybody else ended. **Play again** starts
  another game with the same decks.
- After a game, **Draw a card** shows what you would have drawn next, as often as you like, and **Show Bot's hand** what a bot
  held back. With others online, **Reveal my hand** lets everybody look at your hand and at the cards that you draw there.
- **Save record** saves a file that replays the game. Attach it to a bug report. Inside
  another app's preview it shows the record to copy instead.

## Draft

On **Draft** you and up to seven bots each open a pack of Foundations, Bloomburrow or Magic 2010, take one card and pass
the rest on, until all cards of three packs are taken. Out of yours you build a deck of 40 cards, and then you play
against the bots, each with the deck that it drafted.

- Click a card to choose it, and **Take it**. A double click does both. On a phone, a tap opens the card first.
  Your cards so far lie below the pack, sorted by cost.
- **Hint** marks the card that a bot would take. The bot knows how good the cards were in games between bots,
  and which colours you have so far.
- **Build it for me** makes the deck that a bot would play. Or click cards into the deck yourself, and **Add the lands**
  fills it up to 40 with basic lands that fit your costs. You can have as many basic lands as you like. **Undo** takes
  back each change.
- Play one game or a best of three against each bot, in any order. The page counts whom you have beaten. Between two
  games of a match, and between two matches, you can change your deck.
- The browser keeps your draft after each card, and the decks with it, also one that is not ready yet. It can only go on
  with the version of the engine that it began with.
- You can also draft [with others](#playing-with-others).

## Playing with others

Two to six people can play together, with bots in free seats. One of you runs the
[game server](https://github.com/Xioshiva/openmagic-stack-online). It can hand out this page, too, so
that the others only need a browser:

```sh
online-server --web path/to/openmagic-stack-web
```

The page as one file works as well: choose **Play with others** and type the address of the server.

- Whoever makes the room is its host and gives its code, or the link, to the others. The host chooses the
  format and the time limit, puts bots into free seats, and starts the game.
- Instead, the host can choose a set to **draft** under **Decks**: everybody opens three packs, takes cards and builds a deck
  out of them, as in a draft alone. Bots take the free places around the table, up to eight in all. Everybody goes at
  their own pace, and the page says for whom you wait. Then you play with these decks, as often as you like,
  and can change yours between two games. **Draft again** lets everybody begin anew, and new people come in.
  This needs a server that knows drafts.
- Two players can play a best of three. After each game, both change their decks as in a game alone. With a time limit,
  they have three minutes for it. Whoever is away for so long plays on with the deck from before.
- Whoever opens the link writes their name and joins. Everybody chooses a deck of this page or pastes their own list, and
  says that they are ready. The host needs no button for that and starts the game.
- If the connection is lost, the page comes back by itself, also after you load it again. Meanwhile,
  the host can let a bot play for whoever is away. After you closed the tab, the same link or the start page leads back
  to your seat, as long as you use the same browser.
- **Emotes** shows the others one of eight faces for a moment, such as "Nice!" or "Good game". If somebody does too much
  of it, switch off what they show there.
- With a time limit, a rope burns down at whoever decides in the last 20 seconds, and then a red one for their time in
  reserve. When that is used up, the server passes for them, and the game goes on. Without a limit, nobody has to hurry.
- **Let a bot play for me** is for a short break. You go on yourself whenever you like.

The page carries no sound. If you talk in another program meanwhile, turn on **Show others when I speak**: then
your name lights up for everybody while you speak. The page measures in your browser how loud your microphone
is, and sends only that number. Browsers allow this only on pages with https, on `localhost`, and in files that you open.
With **Key for Discord**, the host can let a [Discord bot](https://github.com/Xioshiva/openmagic-stack-online/tree/main/discord) in
the voice channel tell who speaks. Then nobody has to turn on anything.

## A public page

Each change on main also publishes the page as one file with GitHub Pages, after the tests. This begins when
Pages is switched on in the settings of the repository, under **Pages**, **Source**: **GitHub Actions**. A fork can
do the same. Many browsers don't let a public page reach a game server in your own network. Open the page that
the server hands out instead.

## Files

| File | What it does |
|---|---|
| `game.js` | Runs a game: messages, bots, when to ask the player. Knows nothing about the page |
| `foresight.js` | How a fight would end, in words |
| `gained.js` | What a card has at the moment beyond its print, in words |
| `news.js` | What others did since the player's last turn, and what they took from the player |
| `sounds.js` | Which event has a sound, and plays it. There are no sound files |
| `view.js`, `icons.js`, `style.css` | Draw the game. Replace these for your own graphics |
| `main.js` | Start screen, and connects the parts |
| `online.js` | The connection to a game server. A copy, see below |
| `online-table.js` | A game on a server, with the same outside as the one in `game.js` |
| `credits.js` | Whose work this is, below the start screens, and whom a set names for the hints of its draft |
| `lobby.js`, `online-page.js` | Draw what belongs to playing with others: rooms, names, chat |
| `seats.js` | Keeps the way back to rooms after the tab was closed |
| `emotes.js` | The faces that players of an online game show each other |
| `voice.js` | Measures how loud somebody speaks |
| `decks.js` | Asks the engine about a pack: its formats, its ready-made decks, and lists that somebody pasted |
| `guide.js` | The lessons of a first game, and when each of them comes up |
| `card-search.js` | The window that finds cards and puts them into a deck. The engine does the search |
| `deck-field.js` | Draws the choice of a deck, on the start page and in a room |
| `draft.js` | A draft: packs, picks, the deck, and how the games with it went. Knows nothing about the page |
| `draft-page.js` | Draws a draft |
| `online-draft.js` | The same for a draft with others, where the server deals the packs |
| `sideboard.js` | Which cards go in and out between two games of a match, and the window for it |
| `deck-import.js` | What to do with a link to a deck, and what was read from a list. The engine reads the lists |
| `storage.js` | What the browser remembers |
| `start.js` | Starts the page. Replace it to add players of your own |
| `packs/` | The cards and decks to choose from. Each pack can be taken out, see [its README](packs/README.md) |
| `pictures.js` | Looks up card pictures on Scryfall for packs that ask for them, and loads them |
| `mana.js` | Covers the page's own mana symbols with the official ones from Scryfall, for the same packs |
| `loading.js` | Waits for the pictures of all decks before a game, but not for long |
| `engine/` | The engine, as a git submodule at the commit that this page was tested with |
| `test.mjs` | Plays whole games through `game.js`: `node test.mjs` |
| `test-online.mjs` | Plays whole games with others, on a small server written in JavaScript: `node test-online.mjs`. With the path of a real server after it, on that one |

This repository holds no card art and no official symbols. Please keep it that way.
Pictures of real cards and the official mana symbols come from Scryfall while you play, so they need internet.
Without it, the page draws text cards and symbols of its own.

## Other players

A language model can play too: [openmagic-stack-agent](https://github.com/Xioshiva/openmagic-stack-agent)
adds an AI agent to this page. To add a player of your own, copy `start.js` and call
`start({ players })`; `main.js` says what a player is.

## A newer engine

The engine changes often, so this repository names the commit it works with. To move on:

```sh
git -C engine fetch origin && git -C engine checkout origin/main
engine/crates/wasm/build.sh web && node test.mjs
git commit -m "Use a newer engine" engine
```

That brings new cards, ban lists and ready-made decks along: they are in `engine/crates/cards/data/magic`.
A kind of question that the page does not know is shown with its text and its options.

The game server has an engine of its own, which can be newer than this one.

## A newer `online.js`

It belongs to the game server, so change it there. To get a newer copy, with both repositories next to each other:

```sh
{ head -1 online.js; cat ../openmagic-stack-online/clients/js/online.js; } > new.js && mv new.js online.js
node test-online.mjs
```

## License

[GPL-3.0-or-later](LICENSE), with the [notice](NOTICE.md) about Wizards' content. This project was part of the
[engine's repository](https://github.com/Xioshiva/openmagic-stack) until the end of 2026, and older commits mention files there.
