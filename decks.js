// What the engine says about a pack: its formats, its ready-made decks, and lists from anywhere.
import * as engine from './engine/crates/wasm/pkg/rules_wasm.js'

/** The packs whose cards and formats the engine has now. It has one set of cards at a time. */
let inUse = []

/** Calls `work` with the cards of a pack in the engine. `rules`: the pack whose formats count, if it is another one. */
export async function withCards(pack, work, rules = pack) {
  const [cards, formats] = await Promise.all([pack.load(), rules.formats?.()])
  if (inUse[0] !== pack || inUse[1] !== rules) {
    inUse = []
    engine.useCards(cards)
    engine.useFormats(...formats ?? [])
    inUse = [pack, rules]
  }
  return work()
}

/** The decks of a pack that a format allows: [{name, list}]. */
export async function readyDecks(pack, format, rules) {
  const text = typeof pack.decks === 'function' ? await pack.decks()
    : Object.entries(pack.decks).map(([name, list]) => `== ${name}\n${list}`).join('\n\n')
  return withCards(pack, () => {
    const decks = JSON.parse(engine.readyDecks(text, format))
    // They begin with those of the format with the strongest cards. Where every card is allowed, easy ones come first.
    const { pool } = JSON.parse(engine.formats()).find(f => f.id === format)
    const first = pool ? [] : (pack.easy ?? []).flatMap(name => decks.filter(d => d.name === name))
    return [...new Set([...first, ...decks])]
  }, rules)
}

/**
 * What a list from anywhere says, with the names of this pack's cards: see importDeck in engine/docs/FORMATS.md.
 * `ways` is the deck with each of its cards that can lead it in this format, the likeliest first: [{name, deck, list}].
 */
export const readList = (pack, text, format, rules) => withCards(pack, () => {
  const found = JSON.parse(engine.importDeck(text))
  const ways = JSON.parse(engine.withLeaders(format, JSON.stringify(found.deck)))
  return { ...found, ways: ways.map(w => ({ ...w, name: w.deck.commanders.join(' and ') })) }
}, rules)

/** What a format asks for, in a few words. */
export function formatInWords({ min_main, max_main, max_copies, commander, leaders, config, min_players, max_players }) {
  const size = min_main === max_main ? `${min_main} cards` : `At least ${min_main} cards`
  const led = !commander ? '' : leaders === 'oathbreaker' ? ' with a planeswalker and its spell' : ' with the commander'
  const life = `${config.starting_life} life${config.multiplayer_life ? `, or ${config.multiplayer_life} with more than two players` : ''}`
  return [
    min_main ? size + led : 'Any deck',
    max_copies && (max_copies === 1 ? 'one of each' : `up to ${max_copies} of each`),
    life,
    min_players === max_players ? `${max_players} players` : `${min_players} to ${max_players} players`,
  ].filter(Boolean).join(', ')
}
