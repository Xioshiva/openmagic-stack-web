// Where somebody chooses a ready-made deck or writes their own list, for the start page and for a room.
import { adviceFor, wordsFor } from './deck-import.js'
import { withCard } from './decks.js'
import { ask, h } from './view.js'

/** The value of the menu entry for a list of one's own. */
export const OWN = 'own'
/** The value of the menu entry for a ready-made deck that comes by chance. */
export const ANY = 'any'
/** More than any real deck, and less than a game server takes in one message. */
const LONGEST_LIST = 20_000

/**
 * Menu entries for decks, by position, with a heading for each pack if there are several. `last` is the text of an
 * entry for a list of one's own, and `any` of one for a deck by chance, if there is one.
 */
export function deckOptions(decks, last, any) {
  const packs = [...new Set(decks.map(d => d.pack))]
  const entries = pack => decks.flatMap((d, i) => (d.pack === pack ? [h('option', { value: i }, d.name)] : []))
  return [...packs.length > 1 ? packs.map(pack => {
    const group = h('optgroup', { label: pack })
    group.append(...entries(pack))
    return group
  }) : entries(packs[0]), any && decks.length ? h('option', { value: ANY }, any) : null, h('option', { value: OWN }, last)].filter(Boolean)
}

/** Its parts are elements to put on a page: `select`, `list`, `led` (the choice of a commander), `told`, and `finder`, a button. */
export class DeckField {
  /**
   * own: a list that the player wrote earlier. Without it, their own list starts as the deck that was shown.
   * leader: the commander that they chose for it.
   * read(text): what a list says, see readList in decks.js. If it fails, the list goes on as it is written.
   * find(field): opens a search for cards to put into the deck.
   * onChange(): called when the player changes something.
   * any: {label, text} of a menu entry for a deck by chance. Whoever asks for the deck chooses it then, see `any`.
   */
  constructor({ label, name, rows, own, leader, read, find, onChange = () => {}, any = null }) {
    Object.assign(this, { label, name, own, read, onChange, wanted: leader, chance: any })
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
    this.finder = h('button.quiet', { type: 'button', onclick: () => find(this) }, 'Find cards')
  }

  /** The ready-made deck that is chosen, if any. */
  get known() {
    return this.decks[this.select.value]
  }

  /** Whether the deck comes by chance. */
  get any() {
    return this.select.value === ANY
  }

  /** What is chosen, as a text to remember: the name of a deck, or ANY or OWN. */
  get choice() {
    return this.any ? ANY : this.known?.name ?? OWN
  }

  /** Lets the player choose from these decks: [{name, list, pack}]. `choice`: see there. Without that deck, the one at `or` is chosen. */
  offer(decks, choice, or) {
    this.decks = decks
    this.select.replaceChildren(...deckOptions(decks, 'My own list', this.chance?.label))
    const same = decks.findIndex(d => d.name === choice)
    const kept = choice === OWN || (choice === ANY && this.chance) ? choice : same >= 0 ? same : or % decks.length
    this.select.value = decks.length ? kept : OWN
    this.show()
  }

  show() {
    const { known, any } = this
    this.list.readOnly = Boolean(known)
    this.list.hidden = any
    this.finder.hidden = any
    if (!any) this.list.value = known?.list ?? this.own ?? this.list.value
    this.told.textContent = any ? this.chance.text : ''
    this.led.hidden = true
    if (!known && !any) this.look()
  }

  /** Reads the player's own list and says what is in it. Returns that, or null. */
  async look() {
    const text = this.list.value
    if (this.known || this.any) return null
    const advice = adviceFor(text)
    const found = advice || !text.trim() ? null : await this.read(text).catch(() => null)
    // The player can have gone on meanwhile.
    if (this.known || this.any || text !== this.list.value) return found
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

  /** The deck as the engine writes it, or what the player wrote if it can't be read. */
  async plain() {
    return this.take().then(deck => deck.list, () => this.list.value)
  }

  /**
   * Puts cards into the main deck, or takes them out of it. part: 'sideboard' for that one.
   * A ready-made deck becomes the player's own list then.
   */
  async change(card, by, part = 'deck') {
    const { known, own } = this
    if (known && own?.trim() && own.trim() !== known.list.trim() && !await ask('Replace your own list?',
      `You have a list of your own. If you change "${known.name}", that becomes your list instead.`, [['Replace it', true]])) return
    this.own = withCard(await this.plain(), card, by, part)
    this.select.value = OWN
    this.show()
    await this.look()
    this.onChange()
  }
}
