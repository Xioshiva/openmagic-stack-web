// Real Magic cards. The repository holds only names and rules for the engine;
// the player's browser gets the pictures and the mana symbols from Scryfall.

/** Which printing to show where the usual one looks out of place: a set code. */
const printings = {
  Plains: 'dom', Island: 'dom', Swamp: 'dom', Mountain: 'dom', Forest: 'dom',
  'Blood Artist': 'jmp', Counterspell: 'ema', 'Doom Blade': 'm12', 'Elvish Archdruid': 'm13',
  'Giant Growth': 'm14', 'Grave Titan': 'm12', Guttersnipe: 'm19', 'Lightning Bolt': 'm11',
  'Mind Rot': 'm21', Opt: 'dom', Pacifism: 'm20', Pyroclasm: 'm11', 'Raging Goblin': 'm10',
  'Rampant Growth': 'm12', Shock: 'm21', 'Siege-Gang Commander': 'dom', 'Sign in Blood': 'm13',
  'Swords to Plowshares': 'ema', Unsummon: 'm20', 'Young Pyromancer': 'm14',
}

const easy = [
  'Red: goblins', 'Green: elves and big creatures', 'White and blue: fliers and control',
  'Black: creatures and removal', 'Blue and red: spells',
]

/** The decks of a first game with explanations: few words, and something to do in most turns. */
const first = {
  mine: `17 Forest
4 Runeclaw Bear
3 Garruk's Companion
4 Centaur Courser
3 Giant Spider
2 Rumbling Baloth
2 Colossal Dreadmaw
4 Giant Growth
1 Vastwood Gorger`,
  theirs: `18 Mountain
3 Raging Goblin
4 Goblin Piker
4 Gray Ogre
3 Canyon Minotaur
2 Hill Giant
2 Fire Elemental
3 Shock
1 Lava Axe`,
}

/** Files of the engine that were read. */
const files = new Map()

/** Reads such a file. A page in one file brings them along, see bundle.sh. */
function read(name) {
  if (!files.has(name)) {
    const text = globalThis.REAL_CARDS?.[name] ?? fetchFile(name)
    files.set(name, text)
    // The next try can work.
    text.catch(() => files.delete(name))
  }
  return files.get(name)
}

async function fetchFile(name) {
  const reply = await fetch(new URL(`../engine/crates/cards/data/magic/${name}`, import.meta.url))
  if (!reply.ok) throw new Error(`${name}: ${reply.status}`)
  return reply.text()
}

export default {
  name: 'Real Magic cards, with pictures',
  /** One card per line, in the same order as the engine's `magic_cards`. Stickers and dungeons belong to cards that use them. */
  load: async () => (await Promise.all([read('tokens.jsonl'), read('cards.jsonl'), read('stickers.jsonl'), read('dungeons.jsonl')])).join('\n'),
  formats: () => Promise.all([read('formats.json'), read('pools.txt')]),
  decks: () => read('decks.txt'),
  easy,
  first,
  /** What can be drafted, see engine/docs/DRAFT.md: a name, and the file of the engine. */
  sets: {
    fdn: { name: 'Foundations', load: () => read('sets/fdn.json') },
    blb: { name: 'Bloomburrow', load: () => read('sets/blb.json') },
    m10: { name: 'Magic 2010', load: () => read('sets/m10.json') },
  },
  pictures: { printings },
  credit: 'An unofficial fan project, not made, approved or endorsed by Wizards of the Coast. Card names, pictures and mana symbols are property of Wizards of the Coast. ©Wizards of the Coast LLC. The pictures and symbols come from Scryfall, which does not endorse it either.',
}
