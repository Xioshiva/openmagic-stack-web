// What the others did to a player, in few words. Reads the events of the engine (engine/docs/SESSION.md).
// Nothing here knows about the page.

/** "a, b and c". Equal ones count up: "a ×2 and b". */
export function listed(things) {
  const times = new Map()
  for (const t of things) times.set(t, (times.get(t) ?? 0) + 1)
  const all = [...times].map(([t, n]) => (n > 1 ? `${t} ×${n}` : t))
  return [all.slice(0, -1).join(', '), all.at(-1)].filter(Boolean).join(' and ')
}

/** What stands in a line of the log after "Player 2 casts". */
const after = (text, verb) => (text ?? '').replace(new RegExp(`^Player \\d+ ${verb} `), '').replace(/ targeting (.+)$/, ' (on $1)')

/** "2 life, Timber Bear and Night Child": what these events took from a player. Empty if that is nothing. */
export function losses(events, seat) {
  let life = 0
  const cards = []
  for (const { text, event: e } of events) {
    if (e.type === 'life_lost' && e.player === seat) life += e.amount
    if (e.type === 'discarded' && e.player === seat) cards.push(after(text, 'discards'))
    if (e.type === 'moved' && e.from === 'battlefield' && e.to !== 'battlefield' && e.owner === seat && !e.part) {
      cards.push(text?.replace(/ goes to (the command zone|\w+)$/, '') ?? 'a face-down card')
    }
  }
  return { life, cards, words: listed([...(life ? [`${life} life`] : []), ...cards]) }
}

/** Who attacks the player or something of theirs in this view. */
export const attackersOf = (view, seat) => view.combat.filter(({ defender: d }) =>
  d.player === seat || (d.object !== undefined && view.battlefield.some(c => c.id === d.object && c.now.controller === seat)))

/** Whether something on the stack aims at the player or at something of theirs. */
export const aimsAt = (item, view, seat) => item.targets.some(t => t.player === seat
  || view.battlefield.some(c => c.id === t.object && c.now.controller === seat)
  || view.stack.some(s => s.id === t.object && s.controller === seat))

/** Why somebody is out of the game, for a sentence that begins with their name or with "You". */
export const whyOut = reason => ({
  life: 'had no life left', empty_library: 'had to draw a card from an empty library', poison: 'had too many poison counters',
  commander_damage: 'took too much damage from one commander', conceded: 'gave up', effect: 'lost because a card said so',
}[reason] ?? 'lost')

/** At most this many things of one player are named. */
const MOST = 8

/** Collects what happens from the end of a player's turn to their next one. */
export class News {
  constructor(seat) {
    this.seat = seat
    /** Whether the player had a turn before this one. */
    this.again = false
    this.start()
  }

  start() {
    this.events = []
    this.done = false
  }

  /** events: [{text, event}] from an update. */
  add(events) {
    for (const entry of events) {
      const e = entry.event
      if (e.type === 'turn_began') {
        // Two turns in a row leave out nothing.
        if (e.player === this.seat) this.done = true
        else if (this.done) {
          this.again = true
          this.start()
        }
      }
      if (!this.done) this.events.push(entry)
    }
  }

  /** One line for the player and one for each of the others, if there is something to tell. With "Player 2" for names. */
  lines() {
    const who = seat => `Player ${seat + 1}`
    const lost = losses(this.events, this.seat).words
    const others = new Map()
    const of = seat => others.get(seat) ?? others.set(seat, { casts: [], uses: [], attacks: new Map(), ends: [] }).get(seat)
    let attacker
    for (const { text, event: e } of this.events) {
      if (e.type === 'attackers_declared') attacker = e.player
      if (e.type === 'attacked' && attacker !== this.seat && text) {
        const { attacks } = of(attacker)
        const at = text.lastIndexOf(' attacks ')
        const whom = e.defender?.player === this.seat ? 'you' : text.slice(at + 9)
        attacks.set(whom, [...(attacks.get(whom) ?? []), text.slice(0, at)])
      }
      if (e.player === undefined || e.player === this.seat) continue
      if (e.type === 'spell_cast') of(e.player).casts.push(after(text, 'casts'))
      if (e.type === 'ability_activated') of(e.player).uses.push(after(text, 'uses'))
      if (e.type === 'player_lost') of(e.player).ends.push('is out of the game')
    }
    const some = things => (things.length > MOST ? [...things.slice(0, MOST), `${things.length - MOST} more`] : things)
    return [
      ...(lost ? [`You lost ${lost}.`] : []),
      ...[...others].sort(([a], [b]) => a - b).map(([seat, { casts, uses, attacks, ends }]) => `${who(seat)} ${[
        casts.length && `cast ${listed(some(casts))}`,
        uses.length && `used ${listed(some(uses))}`,
        ...[...attacks].map(([whom, by]) => `attacked ${whom} with ${listed(some(by))}`),
        ...ends,
      ].filter(Boolean).join('; ')}.`),
    ]
  }
}
