// A window that finds cards by their name, types, text, colours and cost, and puts them into a deck.
import * as engine from './engine/crates/wasm/pkg/rules_wasm.js'
import { cardsIn, leadersOf, withCards } from './decks.js'
import { asSymbol } from './mana.js'
import { findPictures } from './pictures.js'
import { colorNames, h, symbols, termList } from './view.js'

/** So many cards at a time get ready for the search. In between the page can do something else. */
const STEP = 1500
/** So many cards are on one page of the list. */
const PAGE = 50
const wait = ms => new Promise(done => setTimeout(done, ms))

const types = ['Creature', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Planeswalker', 'Battle', 'Land', 'Legendary', 'Basic']
const costs = [['', 'Any cost'], ...['0', '1', '2', '3', '4', '5', '6'].map(n => [n, `Costs ${n}`]), ['7', 'Costs 7 or more']]
const matches = [['any', 'any of these'], ['all', 'all of these'], ['only', 'no other colours']]

const choice = (name, label, options, props = {}) => h('select', { name, 'aria-label': label, ...props },
  options.map(([value, text]) => h('option', { value }, text)))

/** What stands in the window, as the search of the engine takes it, see engine/docs/FORMATS.md. Left out is what doesn't matter. */
export function queryOf({ words, type, cost, colors, match, format, leader, identity }) {
  return {
    words,
    ...(type && { types: [type] }),
    ...(cost && { min_mana_value: Number(cost), ...(cost !== '7' && { max_mana_value: Number(cost) }) }),
    // "Colourless" stands alone.
    ...(colors.length && { colors: colors.filter(c => c !== 'C'), color_match: match }),
    ...(format && { format }),
    ...(leader && { leader }),
    ...(identity && { identity }),
  }
}

/** Opens in front of the page, and is gone when it closes. */
export class CardSearch {
  /**
   * pack: where the cards come from. rules: the pack whose formats count, if it is another one.
   * formats: [{id, name, commander}]. format: the id of the one that is chosen first.
   * deck: {label, plain(), change(name, by, part)}, where `plain` gives the deck as the engine writes it. See DeckField.
   */
  constructor({ pack, rules, formats, format, deck }) {
    Object.assign(this, { pack, rules, formats, deck, colors: new Set(), found: [], total: 0, asked: 0, list: '' })
    const find = () => this.find()
    this.words = h('input', { type: 'search', name: 'words', placeholder: 'Name, type or text', 'aria-label': 'Words to look for', autocomplete: 'off', spellcheck: false, maxLength: 200, oninput: find })
    this.type = choice('type', 'Type', [['', 'Any type'], ...types.map(t => [t, t])], { onchange: find })
    this.cost = choice('cost', 'Mana value', costs, { onchange: find, title: 'What the card costs in all' })
    this.match = choice('match', 'How the colours are meant', matches, { hidden: true, onchange: find })
    this.format = choice('search-format', 'Format', [['', 'All formats'], ...formats.map(f => [f.id, f.name])], { onchange: () => { this.showBoxes(); this.find() } })
    this.format.value = format ?? ''
    this.leads = h('input', { type: 'checkbox', name: 'leads', onchange: find })
    this.fits = h('input', { type: 'checkbox', name: 'fits', checked: true, onchange: find })
    this.leadsBox = h('label', {}, this.leads, ' Can be the commander')
    this.fitsBox = h('label', { hidden: true }, this.fits, ' Fits your commander')
    const color = c => asSymbol(h('button.symbol', {
      type: 'button', 'data-color': c, 'aria-pressed': 'false', 'aria-label': colorNames[c] ?? 'colourless', title: colorNames[c] ?? 'colourless', onclick: () => this.toggle(c),
    }, c), c)
    this.colorButtons = h('div.colors', { role: 'group', 'aria-label': 'Colours' }, [...'WUBRGC'].map(color))

    this.told = h('p.small', { role: 'status' })
    this.rows = h('ul', { onkeydown: e => this.step(e) })
    this.more = h('button.quiet', { type: 'button', hidden: true, onclick: () => this.find(true) }, 'Show more')
    this.details = h('div.details', { 'aria-live': 'polite' })
    this.dialog = h('dialog.finder', { 'aria-label': 'Find cards', onclose: () => this.dialog.remove() },
      h('header', {}, h('h2', {}, deck ? `Find cards for ${deck.label.toLowerCase()}` : 'Find cards'),
        h('button.quiet', { type: 'button', 'aria-label': 'Close', onclick: () => this.dialog.close() }, '✕')),
      h('div.filters', {}, this.words, this.colorButtons, this.match, this.type, this.cost, this.format, this.leadsBox, this.fitsBox),
      h('div.results', {}, h('div.found', {}, this.told, this.rows, this.more), this.details))
    this.ready = this.prepare()
    this.ready.catch(() => {})
  }

  async open() {
    document.body.append(this.dialog)
    this.dialog.showModal()
    this.words.focus()
    this.showBoxes()
    await this.readDeck()
    await this.find()
  }

  /** Every card has to be read once. That takes a second or two with all of them. */
  async prepare() {
    for (;;) {
      const left = await withCards(this.pack, () => engine.prepareSearch(STEP), this.rules)
      if (!left) return
      this.told.textContent = `Looking through the cards for the first time, ${left.toLocaleString('en')} to go…`
      await wait(0)
    }
  }

  /** Runs a search of the engine. */
  ask(query) {
    return withCards(this.pack, () => JSON.parse(engine.searchCards(JSON.stringify(query))), this.rules)
  }

  /** Notes what is in the deck, and which colours its commander allows. */
  async readDeck() {
    if (!this.deck) return
    this.list = await this.deck.plain()
    const names = leadersOf(this.list)
    if (String(names) === String(this.leaders ?? [])) return
    this.leaders = names
    await this.ready
    const leaders = await Promise.all(names.map(async name => (await this.ask({ name, limit: 1 })).cards[0]))
    this.identity = [...new Set(leaders.flatMap(c => c?.identity ?? []))]
    this.fitsBox.lastChild.textContent = ` Fits ${names.join(' and ')}`
    this.showBoxes()
  }

  /** The boxes about commanders are only there in formats with them. */
  showBoxes() {
    const led = this.formats.find(f => f.id === this.format.value)?.commander
    this.leadsBox.hidden = !led
    this.fitsBox.hidden = !led || !this.leaders?.length
  }

  toggle(color) {
    const { colors } = this
    if (colors.has(color)) colors.delete(color)
    else {
      if (color === 'C') colors.clear()
      else colors.delete('C')
      colors.add(color)
    }
    for (const b of this.colorButtons.children) b.setAttribute('aria-pressed', colors.has(b.dataset.color))
    this.match.hidden = !colors.size || colors.has('C')
    this.find()
  }

  get query() {
    const leader = !this.leadsBox.hidden && this.leads.checked
    return queryOf({
      words: this.words.value, type: this.type.value, cost: this.cost.value, colors: [...this.colors], match: this.match.value,
      format: this.format.value, leader, identity: !leader && !this.fitsBox.hidden && this.fits.checked ? this.identity : null,
    })
  }

  /** more: adds the next page to what is there. */
  async find(more = false) {
    const asked = ++this.asked
    const from = more ? this.found.length : 0
    try {
      await this.ready
      if (asked !== this.asked) return
      const { query } = this
      const { total, cards } = await this.ask({ ...query, skip: from, limit: PAGE })
      // A player who looks for a card by its name should know why it isn't there.
      const { total: others } = total || !query.identity ? {} : await this.ask({ ...query, identity: null, limit: 0 })
      if (asked !== this.asked) return
      this.total = total
      this.found = [...this.found.slice(0, from), ...cards]
      this.told.textContent = total ? howMany(total) : others ? `${howMany(others)}, but not in the colours of ${this.leaders.join(' and ')}.`
        : 'No card fits. Try fewer words or another filter. The texts are those of this game, such as "draw 2", not the printed ones.'
      this.rows.replaceChildren(...this.found.map(c => this.row(c)))
      this.more.hidden = this.found.length >= total
      if (!more) this.rows.scrollTop = 0
      if (more) this.rows.children[from]?.querySelector('button').focus()
      else this.show(cards[0])
    } catch (e) {
      this.told.textContent = `The search did not work (${e.message}).`
    }
  }

  row(card) {
    const n = cardsIn(this.list, card.name)
    return h('li', { 'data-name': card.name, ...(this.shown?.name === card.name && { 'aria-current': 'true' }) },
      h('button', { type: 'button', onclick: () => this.show(card), onfocus: () => this.show(card) },
        h('span.name', {}, card.name), h('span.cost', {}, symbols(card.cost)),
        h('small', {}, [card.types, card.stats].filter(Boolean).join(', '))),
      this.deck ? h('button.add', { type: 'button', tabIndex: -1, title: `Put it into ${this.deck.label.toLowerCase()}`, 'aria-label': `Add ${card.name}`, onclick: () => this.change(card, 1) }, n ? `${n} +` : '+') : null)
  }

  /** The arrow keys go through the list. */
  step(e) {
    const by = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (!by) return
    e.preventDefault()
    const row = e.target.closest('li')
    const next = by > 0 ? row.nextElementSibling ?? this.more : row.previousElementSibling
    const button = next === this.more ? next : next?.querySelector('button')
    button?.focus()
  }

  /** Shows one card large. Its picture comes a moment later. */
  show(card) {
    if (card?.name === this.shown?.name && this.details.childElementCount) return
    this.shown = card
    for (const row of this.rows.children) {
      if (row.dataset.name === card?.name) row.setAttribute('aria-current', 'true')
      else row.removeAttribute('aria-current')
    }
    if (!card) return this.details.replaceChildren()
    this.picture = h('div.picture', { hidden: true })
    this.buttons = h('div.buttons')
    this.details.replaceChildren(this.picture,
      h('div.big', { className: `big ${colorOf(card)}` },
        h('div.title', {}, h('strong', {}, card.name), h('span.cost', {}, symbols(card.cost))),
        h('div.type', {}, card.types),
        ...card.text.split(' // ').map(part => h('p', {}, symbols(part))),
        card.stats && h('strong.stats', {}, card.stats)),
      termList(JSON.parse(engine.termsIn(card.text))) ?? '',
      this.buttons)
    this.showCount()
    this.findPicture(card)
  }

  /** Waits a moment, because the player can be on the way to another card. */
  async findPicture(card) {
    if (!this.pack.pictures) return
    await wait(250)
    if (this.shown !== card) return
    const { printings = {} } = this.pack.pictures
    const pictures = await findPictures([{ key: card.name, name: card.name, set: printings[card.name] }]).catch(() => new Map())
    const found = pictures.get(card.name)
    if (this.shown !== card || !found) return
    const img = h('img', { src: found.url, alt: '', title: found.artist ? `Artist: ${found.artist}` : '' })
    img.onload = () => { if (this.shown === card) this.picture.hidden = false }
    this.picture.replaceChildren(img)
  }

  showCount() {
    const { deck, shown } = this
    if (!deck || !shown) return
    const format = this.formats.find(f => f.id === this.format.value)
    const line = (part, into) => {
      const n = cardsIn(this.list, shown.name, part)
      const button = (text, label, by) => h('button', { type: 'button', 'aria-label': label, disabled: by < 0 && !n, onclick: () => this.change(shown, by, part) }, text)
      return [h('p', {}, n ? `${n} in ${into}` : `Not in ${into}`),
        button('−', `Take one ${shown.name} out of ${into}`, -1), button('+', `Put one ${shown.name} into ${into}`, 1),
        format?.max_copies === 1 ? null : button('+4', `Put four ${shown.name} into ${into}`, 4)]
    }
    this.buttons.replaceChildren(h('div', {}, line('deck', deck.label.toLowerCase())),
      // Formats with commanders have none.
      format?.commander ? '' : h('div', {}, line('sideboard', 'the sideboard')))
  }

  async change(card, by, part) {
    const back = document.activeElement?.getAttribute('aria-label')
    await this.deck.change(card.name, by, part)
    await this.readDeck()
    this.showCount()
    for (const [i, row] of [...this.rows.children].entries()) if (row.dataset.name === card.name) row.replaceWith(this.row(this.found[i]))
    if (back) this.dialog.querySelector(`[aria-label="${CSS.escape(back)}"]`)?.focus()
  }
}

const howMany = n => `${n.toLocaleString('en')} ${n === 1 ? 'card' : 'cards'}`

function colorOf({ colors }) {
  return colors.length === 1 ? colorNames[colors[0]] : colors.length ? 'gold' : 'grey'
}
