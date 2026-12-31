# Example interface

A small web page to play test games against one or more bots. Plain JavaScript and CSS, no
dependencies. It uses the engine only through the JSON messages in
[docs/SESSION.md](../docs/SESSION.md), so it is also an example of how to build your own.

```sh
crates/wasm/build.sh web       # needs wasm-bindgen, see the top of that file
python3 -m http.server 8000    # in the root of the repository
```

Then open http://localhost:8000/web/. Any web server works.

`web/bundle.sh game.html` makes one HTML file with everything in it, which opens
by double-click. It needs Node.

## Playing

The table is arranged like the one in [Cockatrice](https://cockatrice.github.io).
The engine enforces the rules, so you never move cards or count life yourself.

- Cards with a yellow border can be used now. Click one, or drag it from your hand
  to the table. If there is more than one way to use it, a menu opens. A right click
  always shows the menu.
- The bar on the left shows the step of the turn. Click a later step to go on to it,
  or the arrow to go on to the next turn.
- To attack, click the creatures that should attack, then the button. **Attack with all**
  attacks with everything at once.
- Many equal cards lie on a pile, with their number on it.
- Click a graveyard, exile pile or command zone to look through it.
- A card that can be cast in another way, or as another face, asks which one you want and
  shows what it costs. Point at a card with two sides to see the other one too.
- Point at a card to read it. Space presses the main button.
- The rules give you a chance to act at every step. Under Options, **Ask me** sets how often the
  page stops for that. "At useful moments" stops in your main phases, in combat, at
  the end of the opponent's turn, and when the opponent uses something you can
  answer. Choose "at every step" to test the timing rules.
- Turn off **Pay mana for me** to tap lands yourself.
- **AI agent** as the bot lets a language model play. It needs a small program on your
  computer, see [its README](../addons/agent/README.md).
- **Save record** saves a file that replays the game. Attach it to a bug report. Inside
  another app's preview it shows the record to copy instead.

## Files

| File | What it does |
|---|---|
| `game.js` | Runs a game: messages, bots, when to ask the player. Knows nothing about the page |
| `view.js`, `icons.js`, `style.css` | Draw the game. Replace these for your own graphics |
| `main.js` | Start screen, and connects the parts |
| `players.js` | Lists players from outside the engine, such as the AI agent. Can be left out |
| `packs/` | The cards and decks to choose from. Each pack can be taken out, see [its README](packs/README.md) |
| `pictures.js` | Looks up card pictures on Scryfall for packs that ask for them |
| `test.mjs` | Plays whole games through `game.js`: `node web/test.mjs` |

This repository holds no card art and no official symbols. Please keep it that way.
Pictures of real cards come from Scryfall while you play, so they need internet.
Without it, the page draws text cards.
