// Between two games of a match: which cards the player takes into their deck and out of it.
// `Sideboarding` knows nothing about the page, `sideWindow` draws it.
import { h, symbols } from './view.js'

const sum = list => [...list.values()].reduce((a, b) => a + b, 0)
const other = { main: 'sideboard', sideboard: 'main' }

/** What a cost is worth: "{2}{G}" is 3. */
export const worth = cost => [...(cost ?? '').matchAll(/\{([^}]+)\}/g)].reduce((n, [, s]) => n + (/^\d+$/.test(s) ? Number(s) : s === 'X' ? 0 : 1), 0)

const groups = ['Creatures', 'Other spells', 'Lands']
function groupOf(card) {
  const types = card?.types ?? []
  return types.includes('land') ? 2 : types.includes('creature') ? 0 : 1
}

export class Sideboarding {
  /**
   * next: what the match waits for, see "Matches" in engine/docs/SESSION.md.
   * cardOf(name): the engine's definition of a card, for the order of the lists. Without it they go by name.
   */
  constructor({ deck, original, free_cards: free = [] }, cardOf = () => null) {
    // The engine leaves out a part without cards.
    Object.assign(this, { original: { main: [], sideboard: [], ...original }, free, cardOf })
    this.take(deck)
  }

  take({ main = [], sideboard = [] }) {
    this.now = { main: new Map(main), sideboard: new Map(sideboard) }
  }

  /** Whether there is anything to change at all. */
  get possible() {
    return this.free.length > 0 || sum(this.now.sideboard) > 0
  }

  size(part) {
    return sum(this.now[part])
  }

  before(part, name) {
    return this.original[part].find(([n]) => n === name)?.[1] ?? 0
  }

  /** Moves one copy of a card from this part to the other one. Returns whether there was one. */
  move(name, from) {
    const n = this.now[from].get(name) ?? 0
    if (!n) return false
    this.now[from].set(name, n - 1)
    // Nobody has to keep the basic lands that they took from outside.
    const taken = this.free.includes(name) && from === 'main' && n > this.before('main', name)
    if (!taken) this.now[other[from]].set(name, (this.now[other[from]].get(name) ?? 0) + 1)
    return true
  }

  /** Takes a card that everybody can have as often as they like, such as a basic land in Limited. */
  add(name) {
    this.now.main.set(name, (this.now.main.get(name) ?? 0) + 1)
  }

  /** Back to the deck that the player came with. */
  reset() {
    this.take(this.original)
  }

  /** Whether it is another deck than the one that the player came with. */
  get changed() {
    return Object.entries(this.now).some(([part, cards]) => [...cards].some(([name, n]) => n !== this.before(part, name)))
  }

  /**
   * The cards of a part: [{label, cards: [{name, n, by, card}]}], where `by` says how many more there are than at the
   * beginning. A card that has left stays as 0, so that nothing moves away under the mouse.
   */
  rows(part) {
    const names = new Set([...this.original[part].map(([name]) => name), ...this.now[part].keys()])
    const all = [...names].map(name => {
      const n = this.now[part].get(name) ?? 0
      return { name, n, by: n - this.before(part, name), card: this.cardOf(name) }
    }).filter(({ n, by }) => n || by)
    all.sort((a, b) => worth(a.card?.cost) - worth(b.card?.cost) || a.name.localeCompare(b.name))
    return groups.map((label, i) => ({ label, cards: all.filter(c => groupOf(c.card) === i) })).filter(g => g.cards.length)
  }

  /** The deck as the engine takes it. */
  get deck() {
    const list = part => [...this.now[part]].filter(([, n]) => n)
    return { main: list('main'), sideboard: list('sideboard') }
  }
}

/**
 * The window for it. side: a Sideboarding. game: the number of the next game.
 * hint: how to use it. error: why the engine did not take the deck, or null.
 * onGo(deck), onBack(): what the buttons do. onMove(): the deck has changed. onPoint(event, name): the mouse is on a card.
 */
export function sideWindow({ side, game, hint, error, onGo, onBack, onMove, onPoint }) {
  const problem = h('p.problem', { role: 'alert' }, error ?? '')
  const lists = h('div.both')
  const reset = h('button.quiet', { type: 'button', 'data-key': 'side reset', onclick: () => { side.reset(); show('side reset') } }, 'Undo all changes')
  const box = h('section.window.side', { 'aria-label': `Your deck for game ${game}` },
    h('header', {}, h('h2', {}, `Your deck for game ${game}`), h('button.quiet', { onclick: onBack, 'aria-label': 'Close' }, '✕')),
    h('p.small', {}, hint),
    lists, problem,
    h('div.buttons', {},
      h('button.main', { onclick: () => onGo(side.deck), 'data-key': 'side go' }, `Start game ${game}`),
      reset, h('button.quiet', { onclick: onBack, 'data-key': 'side back' }, 'Back')))

  const row = (part, { name, n, by, card }) => h(`button.swap${n ? '' : '.none'}`, {
    type: 'button', 'data-key': `side ${part} ${name}`, 'data-id': `name:${name}`,
    'aria-label': `${n} ${name}${by ? `, ${Math.abs(by)} ${by > 0 ? 'more' : 'fewer'} than before` : ''}. Move one ${part === 'main' ? 'to the sideboard' : 'into the main deck'}`,
    onclick: () => { if (side.move(name, part)) show(`side ${part} ${name}`) },
    onmouseenter: e => onPoint(e, name),
  }, h('b', {}, n), h('span.name', {}, name), by ? h(`i${by > 0 ? '.more' : ''}`, {}, `${by > 0 ? '+' : '−'}${Math.abs(by)}`) : null, h('span.cost', {}, symbols(card?.cost)))

  const list = (part, label) => {
    const rows = side.rows(part)
    return h(`section.${part}`, { 'aria-label': label },
      h('h3', {}, label, h('b', {}, side.size(part))),
      part === 'main' && side.free.length ? h('div.free', {}, side.free.map(name => h('button.quiet', { type: 'button', 'data-key': `side add ${name}`, onclick: () => { side.add(name); show(`side add ${name}`) } }, `+ ${name}`))) : null,
      // A heading stays in the same column as the first card below it.
      rows.length ? h('div.rows', {}, rows.map(({ label, cards: [first, ...others] }) => h('div.kind', {},
        h('div', {}, h('h4', {}, label, ` ${others.reduce((n, c) => n + c.n, first.n)}`), row(part, first)), others.map(c => row(part, c))))) : h('p.small', {}, 'Nothing.'))
  }

  /** key: the button that had the focus. */
  function show(key) {
    const top = lists.scrollTop
    lists.replaceChildren(list('main', 'Main deck'), list('sideboard', 'Sideboard'))
    lists.scrollTop = top
    reset.disabled = !side.changed
    if (!key) return
    problem.textContent = ''
    onMove()
    lists.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true })
  }
  show()
  return box
}
