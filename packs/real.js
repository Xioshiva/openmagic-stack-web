// Real Magic cards. The repository holds only names and rules for the engine;
// the player's browser gets the pictures from Scryfall.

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
  /** One card per line. */
  load: async () => (await Promise.all([read('tokens.jsonl'), read('cards.jsonl')])).join('\n'),
  formats: () => Promise.all([read('formats.json'), read('pools.txt')]),
  decks: () => read('decks.txt'),
  easy,
  pictures: { printings },
  credit: 'Card names and pictures belong to Wizards of the Coast. Pictures come from Scryfall. This is an unofficial fan project, not approved by either.',
}
