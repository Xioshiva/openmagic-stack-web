# Card packs

A pack is a set of cards that the page can play with. It is a block you can take
out: delete its file and its line in `packs/index.js`.

```js
export default {
  name: 'My cards',
  load: () => '[{"name": "Heath", ...}]',  // what `useCards` takes, or undefined for the starter set
  decks: { 'Name of the deck': '24 Heath\n36 Badger' },
  commander: { 'Name': 'Commander\n1 Old Badger\n\nDeck\n99 Heath' },  // for rooms with commander rules, or leave it out
  pictures: {                              // leave it out to draw text cards
    printings: { Badger: 'abc' },          // which set to take the picture from
  },
  credit: 'Who the cards belong to',
}
```

Definitions are a JSON list or a text with one card per line, see
[engine/docs/CARD_FORMAT.md](../engine/docs/CARD_FORMAT.md). A pack that replaces the starter set
needs its own basic lands and tokens. The real cards that work are listed in
[engine/docs/MAGIC_CARDS.md](../engine/docs/MAGIC_CARDS.md).

Cards with several faces need nothing special: the pictures of the other faces are found by
the names in `faces`. A deck can name such a card as `Front // Back`, too.

Do not put card art, logos or official card text into this repository. Pictures
are looked up by name while playing, see `pictures.js`.
