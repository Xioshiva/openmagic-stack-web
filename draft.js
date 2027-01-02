// A booster draft against bots: packs, picks, the deck, and how the games with it went.
// Knows nothing about the page. draft-page.js draws it. online-draft.js is the one with others.
import { Sideboarding, worth } from './sideboard.js'

/** How many cards a deck has if nobody wants more. */
export const DECK = 40

const count = list => list.reduce((n, [, m]) => n + m, 0)
const basics = { W: 'Plains', U: 'Island', B: 'Swamp', R: 'Mountain', G: 'Forest' }

/** What a player does with the cards from a draft, wherever that is. `state` is a message of the engine, see "Messages" in engine/docs/DRAFT.md. */
export class Building {
  /** The deck that the player works on, {main, sideboard}, or null. */
  unfinished = null

  /**
   * The cards of the player, to divide them into deck and sideboard, see sideboard.js. They begin
   * in the sideboard, or where the player had them the last time.
   * cardOf(name): the engine's definition of a card.
   */
  building(cardOf) {
    const { pool, deck, free_cards: free } = this.state
    // Everybody has as many basic lands as they like, so it doesn't matter who took one.
    const all = new Map()
    for (const { name } of pool) if (!free.includes(name)) all.set(name, (all.get(name) ?? 0) + 1)
    const side = new Sideboarding({ original: { sideboard: [...all] }, free_cards: free, deck: { sideboard: [...all] } }, cardOf)
    if (this.unfinished ?? deck) this.take(side, this.unfinished ?? deck)
    return side
  }

  /** Puts a whole deck of the engine where the player builds theirs. */
  take(side, { main, sideboard = [] }) {
    side.take({ main, sideboard: sideboard.filter(([name]) => !side.free.includes(name)) })
  }
}

/** A draft in the engine of this page. */
export class Drafting extends Building {
  /**
   * engine: the module of rules_wasm. kept: what `keep` gave, to go on with it.
   * Otherwise a new draft begins with `set`, the text of a set file of the engine, `names` of the
   * seats, the player's first, and `seed`, a text with digits.
   */
  constructor(engine, { kept, set, names, seed, rounds = 3 }) {
    super()
    this.seat = 0
    /** Which bot somebody has played against, and who won: {seat: 'won' | 'lost' | 'drawn'}. */
    this.games = { ...kept?.games }
    /** How long the last match was, for the next one: one game, or the best of three. */
    this.best_of = kept?.best_of ?? 1
    this.unfinished = kept?.unfinished ?? null
    /** Which draft it is, because the player can begin another one before the games of this one are over. */
    this.id = kept?.id ?? String(seed)
    if (kept) this.session = engine.DraftSession.fromRecord(kept.record)
    else {
      const [bot] = JSON.parse(engine.draftBots())
      const seats = names.map((name, i) => ({ name, ...(i && { bot }) }))
      this.session = new engine.DraftSession(`{"sets":[${Array(rounds).fill(set).join()}],"seed":"${seed}","seats":${JSON.stringify(seats)}}`)
    }
    this.look()
  }

  /** What to store, as data. */
  keep() {
    return { id: this.id, record: this.session.record(), games: this.games, best_of: this.best_of, unfinished: this.unfinished }
  }

  /** Asks the engine. Its answers are in "Messages" in engine/docs/DRAFT.md. Throws if it refuses. */
  ask(request) {
    const answer = JSON.parse(this.session.handle(this.seat, JSON.stringify(request)))
    if (answer.type === 'error') throw new Error(answer.message)
    return answer
  }

  look() {
    this.state = this.ask({ type: 'look' })
  }

  /** Takes the card at this place of the pack. */
  pick(card) {
    this.state = this.ask({ type: 'pick', revision: this.state.revision, card })
  }

  /** The place of the card that a bot would take here. */
  get advice() {
    return this.ask({ type: 'ask_bot' }).card
  }

  /** The bots, with the one on the left first: [{seat, name, result}]. */
  get others() {
    return this.state.seats.map(({ name }, seat) => ({ seat, name, result: this.games[seat] })).slice(1)
  }

  // ---- The deck ----

  /** The deck that a bot would build out of these cards. */
  get suggestion() {
    return this.ask({ type: 'ask_bot' }).deck
  }

  /** Plays with this deck from now on. Throws what is wrong with it. */
  play({ main }) {
    this.state = this.ask({ type: 'deck', main })
    this.unfinished = null
  }

  /** What starts a game against the bot in this seat. bot: how it plays. */
  setup(seat, { seed, bot, best_of = 1 }) {
    const { seats } = this.state
    const deck = i => JSON.parse(this.session.deck(i))
    return { format: 'limited', seed, best_of, seats: [{ name: seats[0].name, deck: deck(0) }, { name: seats[seat].name, deck: deck(seat), bot }] }
  }
}

const lines = cards => cards.map(([name, n]) => `${n} ${name}`).join('\n')

/** A deck as a list that people can read, and the engine, too. */
export const listOf = ({ main, sideboard = [] }) => `${lines(main)}${sideboard.length ? `\n\nSideboard\n${lines(sideboard)}` : ''}`

/** How many symbols of each colour the costs of these cards have: {W: 3, …}. cards: [[name, n]]. */
export function symbolsIn(cards, cardOf) {
  const all = { W: 0, U: 0, B: 0, R: 0, G: 0 }
  for (const [name, n] of cards) for (const c of cardOf(name)?.cost?.match(/[WUBRG]/g) ?? []) all[c] += n
  return all
}

/**
 * Fills a deck up to 40 cards with basic lands, as its costs need them, and takes out those that were there before.
 * Returns whether it could do anything.
 */
export function addLands(side, cardOf) {
  const { deck } = side
  const spells = deck.main.filter(([name]) => !side.free.includes(name))
  const need = symbolsIn(spells, cardOf)
  const colors = Object.keys(need).filter(c => need[c])
  const places = DECK - count(spells)
  if (!colors.length || places <= 0) return false
  const all = colors.reduce((n, c) => n + need[c], 0)
  // Everybody gets the whole part of their share, and the largest rests get what is left.
  const shares = colors.map(c => ({ c, n: Math.floor(places * need[c] / all), rest: places * need[c] / all % 1 }))
  const left = places - shares.reduce((n, s) => n + s.n, 0)
  for (const s of shares.toSorted((a, b) => b.rest - a.rest).slice(0, left)) s.n++
  for (const name of side.free) for (let n = side.now.main.get(name) ?? 0; n > 0; n--) side.move(name, 'main')
  for (const { c, n } of shares) for (let i = 0; i < n; i++) side.add(basics[c])
  return true
}

/** How many cards besides lands cost 0 or 1, 2, 3, 4, 5, and 6 or more mana: a list of six numbers. */
export function curve(cards, cardOf) {
  const out = Array(6).fill(0)
  for (const [name, n] of cards) {
    const card = cardOf(name)
    if (!card?.types?.includes('land')) out[Math.min(5, Math.max(0, worth(card?.cost) - 1))] += n
  }
  return out
}
