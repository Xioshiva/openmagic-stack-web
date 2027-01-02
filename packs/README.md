# Card packs

A pack is a set of cards that the page can play with. It is a block you can take
out: delete its file and its line in `packs/index.js`.

```js
export default {
  name: 'My cards',
  load: () => '[{"name": "Heath", ...}]',  // what `useCards` takes, or undefined for the starter set
  decks: {                                 // or a function that gets a text with a line `== Name` before each deck
    'Name of the deck': '24 Heath\n36 Badger',
    'Name of a commander deck': 'Commander\n1 Old Badger\n\nDeck\n99 Heath',
  },
  easy: ['Name of the deck'],              // decks to show first where every card is allowed, or leave it out
  formats: async () => [formats, pools],   // what `useFormats` takes, or leave it out for the engine's own
  sets: { mine: { name: 'My cards', load: () => '{"code": "mine", …}' } }, // what can be drafted, see engine/docs/DRAFT.md, or leave it out
  first: { mine: '…', theirs: '…' },       // two easy decks for a first game with explanations, or leave it out
  pictures: {                              // leave it out to draw text cards and the page's own mana symbols
    printings: { Badger: 'abc' },          // which set to take the picture from
  },
  credit: 'Who the cards belong to',
}
```

The page offers a deck in every format that allows it, so a deck for no format is never shown. Formats with
sets and ban lists are explained in [engine/docs/FORMATS.md](../engine/docs/FORMATS.md).

Definitions are a JSON list or a text with one card per line, see
[engine/docs/CARD_FORMAT.md](../engine/docs/CARD_FORMAT.md). A pack that replaces the starter set
needs its own basic lands and tokens. The real cards that work are listed in
[engine/docs/MAGIC_CARDS.md](../engine/docs/MAGIC_CARDS.md).

Cards with several faces need nothing special: the pictures of the other faces are found by
the names in `faces`. A deck can name such a card as `Front // Back`, too.

Do not put card art, logos, official symbols or official card text into this repository. Pictures
are looked up by name while playing, see `pictures.js`, and so are the symbols, see `mana.js`.
