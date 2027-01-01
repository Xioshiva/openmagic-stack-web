// Where somebody chooses a ready-made deck or writes their own list, for the start page and for a room.
import { adviceFor, wordsFor } from './deck-import.js'
import { h } from './view.js'

/** The value of the menu entry for a list of one's own. */
export const OWN = 'own'
/** More than any real deck, and less than a game server takes in one message. */
const LONGEST_LIST = 20_000

/** Menu entries for decks, by position, with a heading for each pack if there are several. `last`: entries after them. */
export function deckOptions(decks, last) {
  const packs = [...new Set(decks.map(d => d.pack))]
  const entries = pack => decks.flatMap((d, i) => (d.pack === pack ? [h('option', { value: i }, d.name)] : []))
  return [...packs.length > 1 ? packs.map(pack => {
    const group = h('optgroup', { label: pack })
    group.append(...entries(pack))
    return group
  }) : entries(packs[0]), h('option', { value: OWN }, last)]
}

/** Its parts are elements to put on a page: `select`, `list`, `led` (the choice of a commander) and `told`. */
export class DeckField {
  /**
   * own: a list that the player wrote earlier. Without it, their own list starts as the deck that was shown.
   * leader: the commander that they chose for it.
   * read(text): what a list says, see readList in decks.js. If it fails, the list goes on as it is written.
   * onChange(): called when the player changes something.
   */
  constructor({ label, name, rows, own, leader, read, onChange = () => {} }) {
    Object.assign(this, { label, name, own, read, wanted: leader })
    this.decks = []
    this.select = h('select', { name, 'aria-label': label, onchange: () => { this.show(); onChange() } })
    this.list = h('textarea', {
      name: `${name}-list`, rows, spellcheck: false, maxLength: LONGEST_LIST, 'aria-label': `${label}: card list`,
      placeholder: 'Paste a list, as Moxfield, MTGTop8, Archidekt, Arena and others write it:\n\n24 Forest\n4 Llanowar Elves (M19) 314\n…',
      oninput: () => { this.own = this.list.value; onChange() },
      // After a paste at once, and when the player is done with the field.
      onchange: () => this.look(), onpaste: () => setTimeout(() => this.look()),
    })
    this.leader = h('select', { name: `${name}-leader`, onchange: () => { this.wanted = this.leader.value; this.tell(); onChange() } })
    this.led = h('label.led', { hidden: true }, 'Commander ', this.leader)
    this.told = h('p.small', { role: 'status' })
  }

  /** The ready-made deck that is chosen, if any. */
  get known() {
    return this.decks[this.select.value]
  }

  /** Lets the player choose from these decks: [{name, list, pack}]. `chosen` is a position, or -1 for their own list. */
  offer(decks, chosen) {
    this.decks = decks
    this.select.replaceChildren(...deckOptions(decks, 'My own list'))
    this.select.value = decks[chosen] ? chosen : OWN
    this.show()
  }

  show() {
    const { known } = this
    this.list.readOnly = Boolean(known)
    this.list.value = known?.list ?? this.own ?? this.list.value
    this.told.replaceChildren()
    this.led.hidden = true
    if (!known) this.look()
  }

  /** Reads the player's own list and says what is in it. Returns that, or null. */
  async look() {
    const text = this.list.value
    if (this.known) return null
    const advice = adviceFor(text)
    const found = advice || !text.trim() ? null : await this.read(text).catch(() => null)
    // The player can have gone on meanwhile.
    if (this.known || text !== this.list.value) return found
    this.found = found
    const ways = found?.ways ?? []
    this.leader.replaceChildren(...ways.map(({ name }) => h('option', { value: name }, name)))
    if (ways.some(w => w.name === this.wanted)) this.leader.value = this.wanted
    this.led.hidden = !ways.length
    this.told.textContent = advice ?? ''
    if (found) this.tell()
    return found
  }

  /** What `found` is with the commander that the player chose, if it can have one. */
  ledWay(found) {
    return found?.ways.find(w => w.name === this.leader.value)
  }

  tell() {
    const { found } = this
    const way = this.ledWay(found)
    // The notes can say which commander was taken, and that was the first one.
    const notes = !way || way === found.ways[0] ? found.notes : []
    this.told.textContent = wordsFor({ ...found, deck: way?.deck ?? found.deck, notes })
  }

  /** The deck to play with: {name, list}. The list is plain, with the names that the engine knows, if it could read it. */
  async take() {
    if (this.known) return this.known
    const text = this.list.value
    const advice = adviceFor(text)
    if (advice) throw new Error(advice)
    const found = await this.look()
    return { name: '', list: (this.ledWay(found) ?? found)?.list ?? text }
  }
}
