// Real Magic cards. The repository holds only names and rules for the engine;
// the player's browser gets the pictures from Scryfall.
import commander from './real-commander.js'

const decks = {
  'Red: goblins': `22 Mountain
4 Raging Goblin
4 Mogg Fanatic
4 Goblin Piker
4 Goblin Chieftain
3 Krenko, Mob Boss
3 Siege-Gang Commander
4 Lightning Bolt
4 Shock
2 Goblin Bombardment
2 Act of Treason
2 Shivan Dragon
2 Arc Lightning`,
  'Green: elves and big creatures': `22 Forest
4 Llanowar Elves
4 Elvish Visionary
3 Elvish Archdruid
4 Grizzly Bears
3 Troll Ascetic
2 Eternal Witness
2 Giant Spider
2 Thragtusk
2 Colossal Dreadmaw
4 Giant Growth
3 Rampant Growth
2 Prey Upon
2 Overrun
1 Garruk Wildspeaker`,
  'White and blue: fliers and control': `11 Plains
11 Island
3 Storm Crow
2 Leonin Skyhunter
3 Cloudkin Seer
2 Man-o'-War
4 Serra Angel
1 Baneslayer Angel
2 Air Elemental
3 Counterspell
3 Mana Leak
3 Swords to Plowshares
2 Pacifism
2 Unsummon
3 Divination
2 Day of Judgment
1 Glorious Anthem
1 Control Magic
1 Jace Beleren`,
  'Black: creatures and removal': `23 Swamp
4 Typhoid Rats
3 Diregraf Ghoul
4 Vampire Nighthawk
3 Hypnotic Specter
2 Blood Artist
3 Gravedigger
2 Nantuko Shade
2 Grave Titan
4 Doom Blade
2 Murder
2 Diabolic Edict
2 Sign in Blood
2 Phyrexian Arena
1 Zombify
1 Mind Rot`,
  'Blue and red: spells': `9 Island
9 Mountain
4 Izzet Guildgate
4 Monastery Swiftspear
4 Young Pyromancer
3 Guttersnipe
2 Prodigal Sorcerer
4 Lightning Bolt
4 Opt
3 Counterspell
3 Unsummon
3 Divination
2 Pyroclasm
2 Blaze
2 Flametongue Kavu
2 Air Elemental`,
}

/** Which printing to show where the usual one looks out of place: a set code. */
const printings = {
  Plains: 'dom', Island: 'dom', Swamp: 'dom', Mountain: 'dom', Forest: 'dom',
  'Blood Artist': 'jmp', Counterspell: 'ema', 'Doom Blade': 'm12', 'Elvish Archdruid': 'm13',
  'Giant Growth': 'm14', 'Grave Titan': 'm12', Guttersnipe: 'm19', 'Lightning Bolt': 'm11',
  'Mind Rot': 'm21', Opt: 'dom', Pacifism: 'm20', Pyroclasm: 'm11', 'Raging Goblin': 'm10',
  'Rampant Growth': 'm12', Shock: 'm21', 'Siege-Gang Commander': 'dom', 'Sign in Blood': 'm13',
  'Swords to Plowshares': 'ema', Unsummon: 'm20', 'Young Pyromancer': 'm14',
}

/** Definitions, one card per line. A page in one file brings them along, see bundle.sh. */
async function load() {
  if (globalThis.REAL_CARDS) return globalThis.REAL_CARDS
  const files = await Promise.all(['tokens', 'cards'].map(async name => {
    const reply = await fetch(new URL(`../engine/crates/cards/data/magic/${name}.jsonl`, import.meta.url))
    if (!reply.ok) throw new Error(`The card definitions did not load (${reply.status}).`)
    return reply.text()
  }))
  return files.join('\n')
}

export default {
  name: 'Real Magic cards, with pictures',
  load,
  decks,
  commander,
  pictures: { printings },
  credit: 'Card names and pictures belong to Wizards of the Coast. Pictures come from Scryfall. This is an unofficial fan project, not approved by either.',
}
