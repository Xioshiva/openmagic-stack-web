// Draws a table (game.js or online-table.js) into the page. Replace this file to change the look.
// The arrangement follows Cockatrice (https://cockatrice.github.io): steps on the
// left, then for each player their piles and rows of cards. Details, the stack of
// everybody and the log are on the right.
import { choiceOf, fighters, kindOf, modesIn, objectOf, onwards, placeOf, shift, steps } from './game.js'
import { foretold } from './foresight.js'
import { few, gained, lost } from './gained.js'
import { icon } from './icons.js'
import { asSymbol } from './mana.js'
import { attackersOf, listed } from './news.js'
import { Sideboarding, sideWindow } from './sideboard.js'
import { play, soundOf } from './sounds.js'

/** h('div.card', {title: 'x'}, child, 'text'). Text is never read as HTML. */
export function h(tag, props = {}, ...children) {
  const [name, ...classes] = tag.split('.')
  const el = document.createElement(name)
  el.className = classes.join(' ')
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k in el) el[k] = v
    else el.setAttribute(k, v)
  }
  el.append(...children.flat().filter(c => c !== null && c !== undefined && c !== false))
  return el
}

/**
 * Asks in a dialog. `answers` are pairs of a label and a value. Resolves to the value, or null without an answer.
 * usual: whether most would take the first answer, and not "Cancel".
 */
export function ask(title, text, answers, usual = false) {
  return new Promise(done => {
    let answer = null
    const box = h('dialog', { onclose: () => { box.remove(); done(answer) } },
      h('h2', {}, title), h('p', {}, text),
      h('div.buttons', {}, answers.map(([label, value], i) => h(`button${usual && !i ? '.main' : ''}`, { type: 'button', autofocus: usual && !i, onclick: () => { answer = value; box.close() } }, label)),
        h(`button${usual ? '' : '.main'}`, { type: 'button', autofocus: !usual, onclick: () => box.close() }, 'Cancel')))
    document.body.append(box)
    box.showModal()
  })
}

export const colorNames = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' }
const landColors = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' }
const title = s => s.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())

/** The engine's words for a card that something would happen to, without what the question says already: "Rest in Peace: exile it". */
export const insteadOf = text => title(text.replace(/^Apply (.+?)(?: first)?(?=:|$)/, '$1').replace(/: If .*? would [^,]*, /, ': ').replace(/ instead\b/, '').replace(/\.$/, ''))

/** Text with symbols such as {2}{G} drawn as small circles, see mana.js. */
export function symbols(text) {
  const symbol = s => asSymbol(h('span.symbol', { 'data-color': s[0], title: colorNames[s] ?? s }, s), s)
  // A cost stays together on one line.
  return (text ?? '').split(/((?:\{[^}]+\})+)/).filter(Boolean).map(part =>
    part[0] === '{' && part.endsWith('}') ? h('span.symbols', {}, part.slice(1, -1).split('}{').map(symbol)) : part)
}

/** Explanations of words on a card: [{name, text}]. */
export const termList = terms => (terms.length ? h('dl.terms', {}, terms.flatMap(({ name, text }) => [h('dt', {}, name), h('dd', {}, symbols(text))])) : null)

function colorClass(card) {
  const colors = card.now.types.includes('land')
    ? card.now.subtypes.map(s => landColors[s]).filter(Boolean)
    : card.now.colors
  return colors.length === 1 ? colorNames[colors[0]] : colors.length ? 'gold' : 'grey'
}

/** The same for a definition, which has only its cost in most cases, and null for the colors. */
export const printedColor = ({ types = [], subtypes = [], cost, colors }) => colorClass({ now: { types, subtypes, colors: colors ?? [...new Set(cost?.match(/[WUBRG]/g))] } })

function typeLine(card) {
  const { supertypes, types, subtypes } = card.now
  const left = [...supertypes, ...types].map(title).join(' ')
  return (card.token ? 'Token ' : '') + left + (subtypes.length ? ` – ${subtypes.join(' ')}` : '')
}

function stats(card) {
  const { power, toughness, types } = card.now
  if (types.includes('creature')) return `${power}/${toughness}`
  if (types.includes('planeswalker')) return card.counters.loyalty ? `♦ ${card.counters.loyalty}` : ''
  if (types.includes('battle')) return card.counters.defense ? `⛨ ${card.counters.defense}` : ''
  return ''
}

function keyword(k) {
  if (typeof k === 'string') return k.replace(/_/g, ' ')
  const [[name, v]] = Object.entries(k)
  if (name === 'landwalk' && v.subtype) return `${v.subtype.toLowerCase()}walk`
  // A number, a mana cost or both of them. Filters and other costs stay out of it.
  const parts = typeof v === 'object' ? [v.number, v.cost] : [v]
  const shown = parts.filter(x => typeof x === 'number' || (typeof x === 'string' && x[0] === '{'))
  return [name.replace(/_/g, ' '), ...shown].join(' ')
}

/** "Hexproof", "Skip step: draw": what is different for a player. Filters stay out of it. */
function playerRule(r) {
  const words = s => title(s.replace(/_/g, ' '))
  if (typeof r === 'string') return words(r)
  const [[name, v]] = Object.entries(r)
  const more = Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? v.what ?? '' : v
  return typeof more === 'object' || more === '' ? words(name) : `${words(name)}: ${String(more).replace(/_/g, ' ')}`
}

/** "Chosen: green, Elf", from what the engine tells about a card. */
function chosen(c, names) {
  if (!c) return null
  const { colors = [], creature_types = [], land_types = [], card_types = [], names: cards = [], players = [], words = [], number } = c
  const all = [...colors.map(x => colorNames[x]), ...creature_types, ...land_types, ...card_types, ...cards, ...players.map(p => names[p]), ...words]
  if (number !== undefined) all.push(number)
  return all.length ? `Chosen: ${all.join(', ')}` : null
}

const titles = { monarch: ['♛', 'The monarch'], initiative: ['⚑', 'Has the initiative'], citys_blessing: ['✦', "Has the city's blessing"] }

/** The monarch, the Ring, speed and so on, as a sign and what it means. */
function standing({ status = {}, room }, nameOf) {
  const out = (status.titles ?? []).map(t => titles[t])
  if (status.speed) out.push([`»${status.speed}`, `Speed ${status.speed}${status.speed === 4 ? ', the maximum' : ''}`])
  if (status.temptations) out.push(['◯', `Tempted by the Ring: ${status.temptations}${status.ring_bearer ? `. Ring-bearer: ${nameOf(status.ring_bearer)}` : ''}`])
  if (room) out.push(['▼', `In a dungeon: ${room.name}. ${room.text}`])
  if (status.completed?.length) out.push([`▣${status.completed.length}`, `Completed dungeons: ${status.completed.length}`])
  return out
}

function isLandOnly(card) {
  return card.now.types.includes('land') && !card.now.types.includes('creature')
}

const phases = [
  ['Untap step', 'untap'], ['Upkeep step', 'upkeep'], ['Draw step', 'draw'], ['First main phase', 'precombat_main'],
  ['Beginning of combat', 'begin_combat'], ['Attackers', 'declare_attackers'], ['Blockers', 'declare_blockers'],
  ['Combat damage', 'combat_damage', 'first_strike_damage'], ['End of combat', 'end_combat'],
  ['Second main phase', 'postcombat_main'], ['End step', 'end', 'cleanup'],
]
const counterColors = { '+1/+1': 'green', '-1/-1': 'red', charge: 'blue', loyalty: 'gold' }

const playerOf = option => {
  const [kind, v] = choiceOf(option)
  return kind === 'player' ? v : kind === 'target' ? v.player : undefined
}
/** The size of a phone, or of a window like that, as in style.css. */
const SMALL = '(max-width: 820px), (max-height: 480px)'

const tooFull = el => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1
/** How long a finger stays on a card to read it, in milliseconds. */
const HOLD = 400
/** From this many options on, the player searches in a list. */
const MANY = 30

/** Cards have one picture per name. Tokens can share names, so they go by `id` if they have one. */
export const pictureKey = card => (card.token ? `token ${card.id ?? card.name}` : card.name)

export class View {
  /**
   * onSettings is called after the player changed a setting, and onDraw after the page was drawn.
   * onFold is called after the player folded the panel with the log away, or opened it again.
   * next: what the button after a game says, which calls onLeave.
   * onAgain, if there is one, starts another game with the same decks.
   * looks: {definition, pictures, credit}. `definition` finds the engine's
   * definition for a card number, `pictures` is a Map from pictureKey to
   * {url, artist}. Without a picture, a card is drawn as text. `explain` gives the
   * words in a text that need an explanation: [{name, text}]. `named`, if there is one,
   * finds a definition by the name of a card, for sideboarding.
   * guide: tells a new player what to do, see guide.js.
   */
  constructor(root, { onLeave, onAgain, onSave, onSettings, onDraw, onFold, next = 'Choose other decks', looks, guide }) {
    this.root = root
    this.guide = guide
    this.looks = looks
    this.onLeave = onLeave
    this.onAgain = onAgain
    this.onSave = onSave
    this.onSettings = onSettings
    this.onDraw = onDraw
    this.onFold = onFold
    this.next = next
    this.previewId = null
    this.logFollows = true
    this.logTop = 0
    this.menu = null
    this.open = null
    this.optionsOpen = false
    /** What the player has read about the end, as its heading. */
    this.endRead = null
    /** The deck that the player changes for the next game of a match, see sideboard.js. */
    this.side = null
    /** Cards that the player puts in order, see `readOrder`, and the one that they drag. */
    this.order = null
    this.held = null
    /** Damage that the player shares out, see `readShares`. */
    this.shares = null
    /** On a small screen: whether a card shows large, whether the stops and the panel are open, and whose cards show. */
    this.reading = false
    this.stopsOpen = false
    this.panelOpen = false
    this.inFront = null
    this.lives = []
    /** How many cards of `afterGame` showed when the page was drawn last, and which. */
    this.unfolded = 0
    this.loose = []
    /** How large the cards of each player are, see `fitLarge`. */
    this.sizes = new Map()
    this.mouse = false
    this.dragged = false
    /** How the engine foresees the fight on the table, see `markFight`. */
    this.outlook = null
    /** Whether the player chooses a target now, and which one is under the mouse. */
    this.targeting = false
    this.pointed = null
    /** The option that the player points at, and what the engine said would pay for each, see `markPayment`. */
    this.considered = null
    this.payments = new WeakMap()
    this.redrawArrows = () => this.drawArrows()
    // The stack moves when the card above it grows or shrinks, and its arrows have to follow.
    this.previewSize = new ResizeObserver(this.redrawArrows)
    this.onResize = () => {
      if (!this.table) return
      if (this.small !== matchMedia(SMALL).matches) return this.draw(this.table)
      this.fit()
      this.drawArrows()
      this.scrollLog(this.log.scrollTop)
    }
    addEventListener('resize', this.onResize)
    addEventListener('scroll', this.redrawArrows)
    this.onKey = e => {
      if (document.querySelector('dialog[open]')) return
      if (e.key === 'Escape') return this.reading ? this.stopReading() : this.closeMenu()
      if (e.key === 'Tab') this.mouse = false
      const plain = !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey
      if (e.key.toLowerCase() === 'f' && plain && !e.target.closest?.('input, select, textarea')) {
        return this.root.querySelector('.switch')?.click()
      }
      // Whoever plays with the mouse means the main button, also after clicking a card.
      const busy = this.mouse ? 'input, select, textarea, .menu' : 'button, input, select, textarea, summary'
      // Nor does the key that goes on all the time start another game.
      if (e.key !== ' ' || e.target.closest?.(busy) || this.table?.ending) return
      e.preventDefault()
      this.root.querySelector('.prompt .main, .window .main')?.click()
    }
    addEventListener('keydown', this.onKey)
    this.onOutside = e => {
      this.mouse = true
      this.pointer = e.pointerType
      if (!e.target.closest('.menu, .can-act, .can-tap, .aim')) this.closeMenu()
    }
    addEventListener('pointerdown', this.onOutside)
    this.onMove = e => { this.pointerAt = [e.clientX, e.clientY] }
    addEventListener('mousemove', this.onMove)
    this.onClick = e => {
      // The end of a long press, see `onHold`.
      if (this.wasHeld) {
        this.wasHeld = false
        return e.stopPropagation()
      }
      // The second click of a double click would hit whatever has moved to this place.
      const last = this.lastClick
      const byKey = !e.clientX && !e.clientY
      const again = last && e.timeStamp - last.timeStamp < 350 && Math.hypot(e.clientX - last.clientX, e.clientY - last.clientY) < 6
      if (again && !byKey && e.target.closest('.board, .phases, .window:not(.side), .stack') && !e.target.closest('[data-key^=draw]')) e.stopPropagation()
      else this.lastClick = e
    }
    root.addEventListener('click', this.onClick, true)
    // There is no room for the card next to the table on a small screen, and a finger points at
    // nothing before it touches. So a tap shows a card large if it does nothing else, and otherwise
    // a long press does.
    this.onTap = ({ target }) => {
      const el = this.small && !this.dragged && target.closest('.card, .item, .link')
      // A tap on a card that the player puts in order moves it to the other place.
      if (el && !el.matches('.can-act, .can-tap, .aim, .slot *')) this.read(el.dataset.id)
    }
    this.onHold = e => {
      this.wasHeld = false
      const el = this.small && e.pointerType !== 'mouse' && e.target.closest('.card, .item, .pile-zone, .swap')
      if (!el || !el.dataset.id) return
      const over = new AbortController()
      const timer = setTimeout(() => {
        this.wasHeld = true
        this.read(el.dataset.id)
      }, HOLD)
      const stop = () => { clearTimeout(timer); over.abort() }
      addEventListener('pointerup', stop, { signal: over.signal })
      addEventListener('pointercancel', stop, { signal: over.signal })
      addEventListener('pointermove', m => {
        if (Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 10) return
        stop()
        // Whoever holds a card that can be dragged wanted to do that.
        if (this.wasHeld && el.closest('.slot')) {
          this.wasHeld = false
          this.stopReading()
        }
      }, { signal: over.signal })
    }
    // Some browsers open a menu of their own after a long press.
    this.onContext = e => { if (this.small && e.target.closest('.board, .window')) e.preventDefault() }
    root.addEventListener('click', this.onTap)
    root.addEventListener('pointerdown', this.onHold)
    root.addEventListener('contextmenu', this.onContext)
  }

  destroy() {
    removeEventListener('resize', this.onResize)
    removeEventListener('scroll', this.redrawArrows)
    this.previewSize.disconnect()
    removeEventListener('keydown', this.onKey)
    removeEventListener('pointerdown', this.onOutside)
    removeEventListener('mousemove', this.onMove)
    this.root.removeEventListener('click', this.onClick, true)
    this.root.removeEventListener('click', this.onTap)
    this.root.removeEventListener('pointerdown', this.onHold)
    this.root.removeEventListener('contextmenu', this.onContext)
  }

  // ---- What the player can click ----

  sortOptions() {
    const { table } = this
    this.byObject = new Map()
    this.byPlayer = new Map()
    /** Cards that only give mana, as long as the engine pays. A click works, but they don't stand out. */
    this.forMana = new Set()
    this.plain = []
    this.ordering = this.readOrder()
    this.sharing = this.readShares()
    this.bottoming = table.toBottom
    if (!table.myTurnToChoose || this.ordering || this.sharing || this.bottoming) return
    const add = (map, key, option) => map.set(key, [...(map.get(key) ?? []), option])
    const [kind] = kindOf(this.state.decision)
    for (const option of this.state.decision.options) {
      if (kind === 'first_turn') this.plain.push(option)
      else if (objectOf(option) !== undefined) add(this.byObject, objectOf(option), option)
      else if (playerOf(option) !== undefined) add(this.byPlayer, playerOf(option), option)
      else this.plain.push(option)
    }
    if (kind !== 'priority' || !table.settings.autoPay) return
    for (const [id, options] of this.byObject) if (options.every(o => o.choice.tap_for_mana)) this.forMana.add(id)
  }

  /** Whether the player can do something with this card that is worth showing. */
  canUse(id) {
    return this.byObject.has(id) && !this.forMana.has(id)
  }

  /** Whether there is any such card. */
  get canUseSome() {
    return this.byObject.size > this.forMana.size
  }

  /**
   * What the player has done so far with the `cards` that they put in order: {top, away, place}, ids
   * from the top of the library down. It lasts while the page is drawn anew for the same question.
   * Returns whether there is such a question now.
   */
  readOrder() {
    const asked = this.table.toOrder
    if (!asked?.cards.every(id => this.find(id))) return false
    const key = `${this.state.revision} ${asked.cards}`
    if (this.order?.key !== key) this.order = { key, cards: asked.cards, place: asked.away, bottom: asked.bottom, top: asked.cards, away: [] }
    return true
  }

  /**
   * The same for damage: `shares` has {now, change}, where `now` is the damage for each place, and `change` whether the
   * player wants to change what most would do. Returns what `toShare` says.
   */
  readShares() {
    const asked = this.table.toShare
    if (!asked) return null
    const key = this.state.revision
    if (this.shares?.key !== key) this.shares = { key, now: asked.usual, change: false }
    return asked
  }

  /** What the engine says about a way to cast a card: {side, by, price...}. */
  way(option) {
    const [choice, value] = choiceOf(option)
    if (choice !== 'cast' && choice !== 'cast_as') return undefined
    const { object, way } = choice === 'cast' ? { object: value, way: 0 } : value
    return this.state.view.casting.find(c => c.object === object && c.way === way)
  }

  /** The usual way to cast a card, out of its options. */
  castOf(options) {
    const ways = options?.filter(o => this.way(o)) ?? []
    return ways.find(o => !this.unusual(o)) ?? ways[0] ?? null
  }

  /** The option that the player points at or holds, or null. What pays for it is marked. */
  consider(option) {
    if (option === this.considered) return
    this.considered = option
    this.markPayment()
  }

  /** What the page listens to on a card, so that it shows what would pay for it. */
  payable(options) {
    const option = this.castOf(options)
    if (!option) return {}
    const leave = () => { if (!this.dragged && !this.menu && !document.querySelector('dialog[open]')) this.consider(null) }
    return { onpointerenter: () => { if (!this.menu) this.consider(option) }, onpointerleave: leave, onblur: leave }
  }

  /** Marks what the engine taps for the option that the player considers, or for what they are casting. */
  async markPayment() {
    const { table, state, considered } = this
    const now = this.marking = {}
    const wanted = table.settings.autoPay && table.myTurnToChoose && (considered || state.view.announcing)
    // The page is often drawn several times for one question.
    const about = considered ?? state
    if (wanted && !this.payments.has(about)) this.payments.set(about, table.payment(considered))
    const used = new Set(wanted ? (await this.payments.get(about))?.objects : [])
    if (now !== this.marking) return
    for (const el of this.root.querySelectorAll('.field .card')) el.classList.toggle('pays', used.has(Number(el.dataset.id)))
  }

  /**
   * Says how the fight ends as it is planned, or as it stands, under the question and on the cards. The last answer stays
   * until the next one comes, which takes a moment in a game on a server.
   */
  async markFight() {
    const { table, state: { view, revision } } = this
    const now = this.foreseeing = {}
    const ahead = table.fightAhead
    const key = JSON.stringify([revision, ahead])
    const about = `${view.turn} ${view.step}`
    if (!ahead) this.outlook = null
    else if (this.outlook?.key !== key) {
      if (this.outlook?.about === about) this.showFight(this.outlook.answer)
      const answer = await table.foresee(ahead)
      if (now !== this.foreseeing) return
      this.outlook = { key, about, answer }
    }
    this.showFight(this.outlook?.answer)
  }

  /** The line for these words is there from the beginning of the question on, so that the cards don't move meanwhile. */
  showFight(answer) {
    for (const el of this.root.querySelectorAll('.fate')) el.remove()
    const line = this.root.querySelector('.outlook')
    if (!line) return
    if (!answer) {
      line.lastChild.data = this.table.fightAsked ? this.say('Click one again to take it back.') : 'Nobody can tell how this ends.'
      return
    }
    const { view, names } = this.state
    for (const [ids, label, kind] of [[answer.gone, 'Dies', 'gone'], [answer.may_go, 'May die', 'maybe'], [answer.at_risk, 'At risk', 'maybe']]) {
      for (const id of ids) this.root.querySelector(`.board .field [data-id="${id}"]`)?.append(h(`span.fate.${kind}`, {}, label))
    }
    const before = line.offsetHeight
    line.lastChild.data = foretold(answer, { view, names, you: this.table.watching ? null : view.viewer, nameOf: id => this.nameOf(id), open: view.step === 'declare_attackers' }).join(' ')
    if (line.offsetHeight === before) return
    this.fit()
    this.drawArrows()
  }

  /** Whether an option uses only a part of a card or has a special price, so nobody should pick it by accident. */
  unusual(option) {
    const way = this.way(option)
    // Some lands cost life, and some things are gone afterwards.
    if (option.choice.tap_for_mana) return !option.text.startsWith('Tap ') || option.text.includes(' lose ')
    return Boolean(way ? way.by || way.side : option.choice.play_land_as)
  }

  /** The question before a commander leaves the command zone, or null for everything else. */
  commanderAsk(option) {
    const way = this.way(option)
    const card = way && this.find(way.object)
    if (!card?.commander || card.zone !== 'command') return null
    const casts = this.state.view.players.flatMap(p => p.commanders).find(c => c.object === card.id)?.casts
    const before = { 1: 'once', 2: 'twice' }[casts] ?? `${casts} times`
    return [`Cast ${way.name || this.nameOf(card.id)}?`, symbols(`From the command zone${way.by ? ` with ${way.by}` : ''} for ${way.price}.${casts ? ` It costs {${2 * casts}} more because you cast it ${before} before.` : ''}`)]
  }

  /** Uses a card, which also closes the pile that the player was looking through. */
  async use(option) {
    const question = this.commanderAsk(option)
    if (question) {
      this.consider(option)
      const yes = await ask(...question, [['Cast', true]], true)
      this.consider(null)
      // The game can go on behind the question, for example without a connection.
      if (!yes || !this.state.decision?.options.includes(option)) return
    }
    this.open = null
    if (this.table.fightAsked) this.table.toggleFight(option)
    else this.table.choose(option)
  }

  pick(options, element, ask = false) {
    const planned = this.table.planned.find(o => options.includes(o))
    if (planned && !ask) return this.use(planned)
    if (options.length === 1 && !ask && !this.unusual(options[0])) return this.use(options[0])
    this.closeMenu()
    const box = element.getBoundingClientRect()
    const use = o => { this.closeMenu(); this.use(o) }
    const aims = options.length > 1 && this.table.fightAsked ? this.aimAt(options, use) : null
    this.menu = h('div.menu', { role: 'menu' },
      aims ? h('p.small', {}, this.say(options[0].choice.attack ? 'Click whom to attack, or choose here.' : 'Click the attacker, or choose here.')) : null,
      options.map(o => {
        const point = on => () => aims?.get(o)?.classList.toggle('pointed', on)
        return h('button', {
          role: 'menuitem', onclick: () => use(o), onmouseenter: e => e.target.focus(), onfocus: () => { point(true)(); this.consider(['cast', 'cast_as', 'activate', 'special'].includes(choiceOf(o)[0]) ? o : null) }, onblur: point(false),
        }, symbols(o === planned ? `Take back: ${this.label(o)}` : this.label(o)))
      }))
    document.body.append(this.menu)
    const { offsetWidth: w, offsetHeight: height } = this.menu
    // Next to the card if the player can also click somebody further up, and otherwise above it.
    const [left, top] = aims
      ? [box.right + 8, Math.min(box.top, innerHeight - height - 8)]
      : [box.left, box.top > height + 8 ? box.top - height - 4 : Math.min(box.bottom + 4, innerHeight - height - 8)]
    this.menu.style.left = `${Math.max(8, Math.min(left, innerWidth - w - 8))}px`
    this.menu.style.top = `${Math.max(8, top)}px`
    this.menu.querySelector('button').focus()
  }

  /** As long as the menu is open, a click on whom these options fight answers too. Returns their places on the page. */
  aimAt(options, use) {
    const places = new Map()
    this.aiming = new AbortController()
    const { signal } = this.aiming
    for (const o of options) {
      const { attack, block } = o.choice
      const { player, object } = attack?.defender ?? { object: block.attacker }
      const el = this.root.querySelector(`.board [data-id="${player === undefined ? object : `p${player}`}"]`)
      if (!el) continue
      places.set(o, el)
      el.classList.add('aim')
      el.addEventListener('click', e => { e.stopPropagation(); use(o) }, { signal, capture: true })
      signal.addEventListener('abort', () => el.classList.remove('aim', 'pointed'))
    }
    return places
  }

  closeMenu() {
    if (this.menu) this.consider(null)
    this.menu?.remove()
    this.menu = null
    this.aiming?.abort()
    this.aiming = null
  }

  /** The engine's text for an option, or a better one where the view knows more. */
  label(option) {
    const [choice, value] = choiceOf(option)
    const { view } = this.state
    const [kind, info] = kindOf(this.state.decision)
    if (choice === 'cast' || choice === 'cast_as') {
      const { object, price, by, side, face_down } = this.way(option)
      if (face_down) return `Cast ${this.nameOf(object)} face down: ${price}`
      // One half of a card has a name of its own.
      const name = side ? this.definition(this.find(object).card % 2 ** 28 + side * 2 ** 28).name : this.nameOf(object)
      return `Cast ${name}${by ? ` with ${by}` : ''}: ${price}`
    }
    if (kind === 'first_turn') return value === view.viewer ? 'I begin' : `${this.state.names[value]} begins`
    if (kind === 'choose_cost') return title(info.costs[value] ?? option.text)
    if (choice === 'mode') return this.modeText(view.announcing, value) || option.text
    if (choice === 'pass') {
      const top = view.stack.at(-1)
      if (top) return `Let ${top.name} resolve`
      const mine = { precombat_main: 'Go to combat', postcombat_main: 'End turn' }
      return onwards(view) ?? (view.active === view.viewer ? mine[view.step] : undefined) ?? 'Continue'
    }
    if (choice === 'done') {
      if (kind === 'choose_copy') return 'Copy nothing'
      if (kind === 'search') return 'Take nothing'
    }
    // What else there is to pay, such as a sacrifice, stands in the question.
    if (choice === 'yes' && /^((\{[^}]+\})+|pay [^,]+)$/.test(info?.cost)) return `Pay ${info.cost.replace(/^pay /, '')}`
    if (kind === 'instead_of_graveyard') return insteadOf(this.table.withNames(option.text))
    if (kind === 'command_zone') return choice === 'yes' ? 'To the command zone' : 'No'
    if (kind === 'may_cast' && choice === 'yes') return info.free ? 'Cast it for free' : 'Cast it'
    return this.table.withNames(option.text)
  }

  question() {
    const { decision, names } = this.state
    const plain = this.plainQuestion()
    return decision.acts_for == null ? plain : `You decide for ${names[decision.acts_for]}: ${plain}`
  }

  plainQuestion() {
    const { view, decision, names } = this.state
    const [kind, info] = kindOf(decision)
    const name = id => this.nameOf(id)
    if (this.bottoming) {
      const { need, chosen } = this.bottoming
      if (need > 1) return `Choose ${need} cards for the bottom of your library.${chosen.length ? ` You have ${chosen.length}. Click one again to take it back.` : ''}`
      return chosen.length ? `${name(chosen[0])} goes to the bottom of your library. Click another card to change that.` : 'Choose the card that goes to the bottom of your library.'
    }
    const spell = view.announcing?.name
    const forSpell = spell ? ` for ${spell}` : ''
    const said = this.table.withNames(decision.question.replace(/^For Player \d+: /, ''))
    const whole = id => this.find(id)?.text ?? ''
    switch (kind) {
      case 'first_turn': return 'You choose who begins. Whoever does draws no card in their first turn.'
      case 'mulligan': {
        const cost = this.table.mulliganCost
        const then = cost ? `If you do, you choose ${cost === 1 ? 'a card' : `${cost} cards`} for the bottom of your library.` : 'The first one is free.'
        return info.taken ? `Keep this hand? Mulligans so far: ${info.taken}. ${then}` : 'Keep this hand?'
      }
      case 'priority': {
        const top = view.stack.at(-1)
        if (top && top.controller !== view.viewer) {
          const at = top.targets.length ? ` on ${listed(top.targets.map(t => this.targetName(t)))}` : ''
          return `${names[top.controller]} is using ${top.name}${at}.${this.canUseSome ? ' Respond?' : ''}`
        }
        const hint = this.canUseSome ? `Click a highlighted card to use it${this.small ? ', hold it to read it' : ''}.` : 'You have nothing to use now.'
        return `${view.active === view.viewer ? 'Your move.' : `${names[view.active]}'s turn.`} ${hint}`
      }
      case 'choose_mode': return `Choose a mode${forSpell}.`
      case 'pay_extra': return spell ? `${spell}: ${said[0].toLowerCase()}${said.slice(1)}` : said
      case 'choose_cost': return `Which cost do you pay${forSpell}?`
      case 'pay_with': return said.replace('Choose what to use', all => all + forSpell)
      // The engine doesn't find words for every effect. Then the whole card says it.
      case 'may_pay': return /^Pay for /.test(said) ? `${said} ${whole(info.source)}` : said
      case 'choose_x': return `Choose X${forSpell}.`
      case 'choose_target': return `Choose a target${forSpell || ` for ${name(info.source)}`}.`
      case 'divide': return `How much goes to ${this.targetName(info.target)}? ${info.remaining} left.`
      case 'choose': {
        const what = { color: 'a colour', creature_type: 'a creature type', land_type: 'a land type', card_type: 'a card type', name: 'a card name', player: 'a player', number: 'a number' }
        return `Choose ${what[info.topic] ?? 'one'} for ${name(info.source)}.`
      }
      case 'proliferate': return 'Click what gets another counter of each kind that it has.'
      case 'choose_counters': {
        const what = decision.options.some(o => o.choice.number != null) ? 'How many counters' : 'Which counter'
        return info.moved != null ? `${what} do you move from ${name(info.object)} to ${name(info.moved)}?` : `${what} do you remove for ${name(info.source)}?`
      }
      case 'which_next': return `Which one is next for ${name(info.source)}?`
      case 'instead_of_draw': return 'You would draw a card. What do you do instead?'
      case 'choose_pile': return `Which pile do you choose for ${name(info.source)}: ${info.piles.map(p => p.map(name).join(', ') || 'nothing').join('; or ')}?`
      case 'choose_door': return `Which door do you choose for ${name(info.source)}?`
      case 'look': return `${name(info.source)} shows you these cards.`
      case 'search_too': return `Search a library as well for ${name(info.source)}?`
      case 'choose_copy': return `What should ${name(info.object)} copy?`
      case 'splice': return `Splice a card onto ${name(info.onto)}? It stays in your hand, and the spell also does what it says.`
      case 'pay_mana': return `Pay ${info.cost}${forSpell}.${info.life ? ` Automatically that costs ${info.life} life.` : ''}`
      case 'declare_attackers': case 'declare_blockers': {
        const verb = kind === 'declare_attackers' ? 'attack' : 'block'
        if (kind === 'declare_blockers') {
          const by = attackersOf(view, decision.acts_for ?? view.viewer).map(a => name(a.attacker))
          const attack = by.length ? `${listed(by)} ${by.length > 1 ? 'attack' : 'attacks'} you.` : ''
          if (!this.byObject.size) return `${attack} You have nobody to block.`.trim()
          if (!this.table.planned.length && this.table.canFight) return `${attack} Click your creatures to block.`.trim()
        }
        const more = this.table.planned.length || this.table.canFight ? '' : ` The rules want somebody to ${verb}.`
        return `Click your creatures to ${verb}.${more}`
      }
      case 'assign_damage': if (this.sharing) {
        const { from, total } = this.sharing
        const all = [...this.shares.now].filter(([, n]) => n).map(([place, n]) => `${n} to ${this.placeName(place)}`)
        return `${name(from)} deals ${total} damage: ${[all.slice(0, -1).join(', '), all.at(-1)].filter(Boolean).join(' and ')}.`
      }
      return `How much damage does ${name(info.attacker)} deal to ${this.targetName(info.to)}? ${info.remaining} left.`
      case 'order_triggers': return 'Which ability goes on the stack next? The last one resolves first.'
      case 'search': return 'Choose a card from your library.'
      case 'to_bottom': case 'to_graveyard': case 'order_top': {
        if (this.ordering) {
          const { top, away, place } = this.order
          const one = top.length + away.length === 1
          return [one ? 'Keep the card on top' : 'Put the cards in order', place && `, or send ${one ? 'it' : 'some'} to the ${place}`, '.'].filter(Boolean).join('')
        }
        return {
          to_bottom: 'Choose cards to put on the bottom of the library.',
          to_graveyard: 'Choose cards to put into the graveyard.',
          order_top: 'Put the cards in order. The last one you pick ends up on top.',
        }[kind]
      }
      case 'choose_to_manifest': return 'Choose which card enters the battlefield face down. The other one goes to your graveyard.'
      case 'ring_bearer': return 'The Ring tempts you. Choose your Ring-bearer.'
      case 'venture': return info.enter ? 'Which dungeon do you enter?' : 'Which room do you go to?'
      case 'leave_tapped': return 'Choose which of these stay tapped.'
      case 'save_it': return `What happens instead of destroying ${name(info.object)}?`
      case 'keep_legend': return 'Choose which legendary permanent to keep.'
      case 'attach_to': return `What does ${name(info.aura)} attach to?`
      case 'merge_on_top': return `Put ${name(info.spell)} on top of ${name(info.with)}? It goes under it if you say no.`
      case 'may': return /^Use the effect of /.test(said) ? `Use the optional effect of ${name(info.source)}? ${whole(info.source)}` : said
      case 'command_zone': return `Put ${name(info.object)} into the command zone instead of ${{ hand: 'your hand', library: 'your library', graveyard: 'your graveyard' }[info.to] ?? info.to}?`
      case 'may_cast': {
        const free = info.free ? ' without paying for it' : ''
        const what = view.casting.find(c => c.object === info.objects[0] && c.way === 0 && c.side)?.name ?? name(info.objects[0])
        const price = said.match(/\? (To do that, .*)/)?.[1]
        return [info.objects.length === 1 ? `Cast ${what} now${free}?` : `Which card do you cast now${free}?`, price].filter(Boolean).join(' ')
      }
      case 'new_target': return `Choose a new target for ${name(info.item)} instead of ${this.targetName(info.old)}.`
      case 'form_bands': return 'Which creatures attack together as a band? Whoever blocks one of them blocks them all.'
      case 'attack_what': return `What does ${name(info.attacker)} attack?`
      case 'choose_mana': return 'Choose which mana to add.'
      case 'order_replacements': return 'Which effect changes the damage first?'
      // The engine words the others itself, also what there is to discard, to sacrifice and to pick.
      default: return said
    }
  }

  showText(label, text) {
    const box = h('section.window.alone', { 'aria-label': label },
      h('header', {}, h('h2', {}, label), h('button.quiet', { onclick: () => box.remove(), 'aria-label': 'Close' }, '✕')),
      h('textarea', { readOnly: true, rows: 16, value: text, onfocus: e => e.target.select() }))
    this.root.append(box)
    box.querySelector('textarea').focus()
  }

  // ---- Looking things up ----

  everyCard() {
    const { view } = this.state
    return [...this.permanents(), ...view.hand, ...view.looking_at, ...view.exile, ...view.sideboard ?? [],
      ...view.players.flatMap(p => [...p.graveyard, ...p.command, ...p.companion ? [p.companion] : []])]
  }
  /** Everything on the table, with the permanents that are phased out. */
  permanents() {
    const { view } = this.state
    return [...view.battlefield, ...(view.phased_out ?? [])]
  }
  phasedOut(card) {
    return (this.state.view.phased_out ?? []).some(c => c.id === card.id)
  }
  find(id) {
    return this.everyCard().find(c => c.id === id)
  }
  nameOf(id) {
    const card = this.find(id)
    if (card) return card.now.name || this.secretName(card) || (card.doors && this.front(card).name) || 'the face-down card'
    return this.state.view.stack.find(s => s.id === id)?.name ?? 'this card'
  }
  /** What a face-down card really is, if this player may know. */
  secretName(card) {
    return (card.secret ?? null) === null ? undefined : this.definition(card.secret).name
  }
  /** The name as it is written on the card. */
  shownName(card) {
    if (card.doors) return card.doors.map(d => (d.unlocked ? d.name : `${d.name} (locked)`)).join(' // ')
    if (card.now.name) return card.now.name
    const secret = this.secretName(card)
    return secret ? `Face down: ${secret}` : 'Face down'
  }
  targetName(t) {
    return t.player !== undefined ? this.state.names[t.player] : this.nameOf(t.object)
  }

  /** place: as in the shares of `toShare`. */
  placeName(place) {
    const { names } = this.state
    return names[[...names.keys()].find(seat => placeOf({ player: seat }) === place)] ?? this.nameOf(place)
  }

  definition(cardId) {
    return this.looks.definition(cardId)
  }

  picture(card) {
    const own = this.definition(card.card)
    if (card.doors) return this.looks.pictures.get(pictureKey(this.front(card)))
    // A copy of another card has that card's name and picture.
    if (own?.name !== card.now.name) return this.looks.pictures.get(card.now.name)
    const picture = this.looks.pictures.get(pictureKey(own))
    const turned = own !== this.front(card) && this.front(card).layout === 'flip'
    return picture && turned ? { ...picture, turned } : picture
  }

  front(card) {
    return this.definition(card.card % 2 ** 28)
  }

  /** The definitions of the other faces. A copy of another card shows none. */
  otherFaces(card) {
    const own = this.definition(card.card)
    if ((card.secret ?? null) !== null) return [this.definition(card.secret)]
    const front = this.front(card)
    if (!front?.faces || own.name !== card.now.name && !card.doors) return []
    // Of a card with two halves, the whole card has nothing but a name.
    return [front, ...front.faces].filter(f => f !== own && f.types?.length)
  }

  /** A whole card as a picture. If it does not load, the card is drawn as text. */
  image(picture) {
    return h(`img${picture.turned ? '.turned' : ''}`, {
      // Without `decoding`, pictures can flicker, because every change draws the page anew.
      src: picture.url, alt: '', draggable: false, decoding: 'sync',
      onerror: () => {
        const before = this.looks.pictures.size
        for (const [key, p] of this.looks.pictures) if (p.url === picture.url) this.looks.pictures.delete(key)
        this.looks.failed = true
        if (this.looks.pictures.size === before) return
        this.drawSoon()
      },
    })
  }

  /** For changes that do not come from the game, such as new pictures. */
  drawSoon() {
    clearTimeout(this.redraw)
    this.redraw = setTimeout(() => {
      if (!this.root.contains(this.preview)) return
      // Not under the player's hands.
      if (this.menu || this.dragged) return this.drawSoon()
      this.draw(this.table)
    }, 50)
  }

  // ---- Drawing ----

  /** The same words for a finger, which can't point at anything without touching it. */
  say(words) {
    return this.small ? words.replace(/Click|Point at/g, 'Tap').replace(/click/g, 'tap') : words
  }

  draw(table) {
    this.table = table
    this.state = table.state
    this.combat = table.combat
    const sound = soundOf(table.fresh.splice(0), this.state.view.viewer)
    if (sound && table.settings.sounds) play(sound)
    this.closeMenu()
    this.sortOptions()
    const { view } = this.state
    const me = view.viewer
    const others = view.players.map(p => p.id).filter(id => id !== me)
    // The log follows the game until the player scrolls it up.
    const logTop = this.log?.scrollTop ?? 0
    if (this.log && Math.abs(logTop - this.logTop) > 2) {
      this.logFollows = this.log.scrollHeight - logTop - this.log.clientHeight < 40
    }
    const { id: focus, key } = document.activeElement?.dataset ?? {}
    const across = this.root.querySelector('.others')?.scrollLeft ?? 0
    const inHand = this.root.querySelector('.hand')?.scrollLeft ?? 0
    const inSide = this.root.querySelector('.side .both')?.scrollTop ?? 0
    const inEnd = ['.end', '.after'].map(at => this.root.querySelector(at)?.scrollTop ?? 0)
    const unfolded = table.after?.reduce((n, { hand, next }) => n + next.length + (hand ? 1 : 0), 0) ?? 0
    if (this.game !== table.match?.game) {
      // Another game of a match: nothing of the last one counts any more.
      Object.assign(this, { game: table.match?.game, newsRead: null, open: null, previewId: null, turn: null, lives: [], logFollows: true })
    }

    // What somebody else casts is worth a look, unless the player reads another card.
    const top = this.stackItems().at(-1)
    const reads = this.reading || this.root.querySelector('.card:hover, .pile-zone:hover, .item:hover') && performance.now() - this.lookedAt < 4000
    if (top && top.id !== this.topItem && (top.draft ? this.wordsOf(top) : this.previewId === 'announcing' || (top.controller !== me && !reads))) this.previewId = top.id
    this.topItem = top?.id

    this.small = matchMedia(SMALL).matches
    this.reading &&= this.small
    this.chooseFront(others)
    this.drawn = new Set()
    this.stack = this.stackZone()
    const areas = others.map(id => this.area(id))
    const mine = this.area(me)
    this.preview = h('section.preview', { 'aria-label': 'Card details', onclick: () => { if (this.reading) this.stopReading() } })
    this.log = this.messages()
    this.arrows = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    this.arrows.classList.add('arrows')
    const panel = this.small ? this.panelOpen : table.settings.panel
    const row = h(`div.others${others.length > 1 ? '.many' : ''}`, {}, areas)
    row.style.setProperty('--others', others.length)
    this.targeting = table.myTurnToChoose && kindOf(this.state.decision)[0] === 'choose_target'
    this.pointed = null
    this.root.replaceChildren(h(`div.table${panel ? '' : '.slim'}${this.reading ? '.reading' : ''}${this.targeting ? '.targeting' : ''}`, {
      onpointerover: e => this.pointAt(e),
    },
      this.phases(),
      h('div.board', {}, row, mine),
      this.small && panel ? h('div.shade', { onclick: () => this.setPanel(false) }) : null,
      h('aside', {}, this.preview, this.small ? null : this.stack, this.news(), this.log, this.tools(), this.fold(panel)),
      this.windows(),
      this.arrows))
    this.lives = view.players.map(p => p.life)

    for (const f of this.root.querySelectorAll('.field, .hand, .others')) f.addEventListener('scroll', this.redrawArrows)
    this.previewSize.disconnect()
    this.previewSize.observe(this.preview)
    if (focus) this.root.querySelector(`[data-id="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true })
    if (key) this.root.querySelector(`[data-key="${key}"]`)?.focus({ preventScroll: true })
    this.showPreview(this.previewId)
    if (!this.state.decision?.options.includes(this.considered)) this.considered = null
    this.markPayment()
    this.markFight()
    // More than three opponents may not fit next to each other. Whoever's turn it is comes into view then.
    row.scrollLeft = across
    const active = this.turn !== view.turn && row.querySelector('.active')
    if (active) row.scrollLeft += active.getBoundingClientRect().left - row.getBoundingClientRect().left
    this.turn = view.turn
    this.scrollLog(logTop)
    this.fit()
    this.root.querySelector('.hand').scrollLeft = inHand
    if (this.side) this.root.querySelector('.side .both').scrollTop = inSide
    const later = this.root.querySelector('.after')
    if (later) {
      // On a low screen, it is the whole window that scrolls.
      for (const [i, el] of [later.parentNode, later].entries()) el.scrollTop = inEnd[i]
      // What is new among them has to be seen.
      const fresh = unfolded > this.unfolded && [...later.querySelectorAll('.card')].find((el, i) => el.dataset.id !== this.loose[i])
      if (fresh) fresh.scrollIntoView({ block: 'nearest' })
      this.loose = [...later.querySelectorAll('.card')].map(el => el.dataset.id)
    }
    this.unfolded = unfolded
    this.drawArrows()
    for (const at of this.guide?.now?.at ?? []) for (const el of this.root.querySelectorAll(at)) el.classList.add('look-here')
    this.onDraw?.()
  }

  /**
   * On a small screen, the cards of one opponent show at a time: of whoever's turn it is, or of somebody
   * with an answer to a new question, until the player taps another one.
   */
  chooseFront(others) {
    const { view, revision } = this.state
    if (!others.includes(this.inFront)) this.inFront = others[0]
    if (this.turn !== view.turn && others.includes(view.active)) this.inFront = view.active
    const [kind] = this.table.myTurnToChoose ? kindOf(this.state.decision) : []
    if (!kind || kind === 'priority' || this.askedAt === revision) return
    this.askedAt = revision
    const has = seat => this.byPlayer.has(seat) || this.permanents().some(c => c.now.controller === seat && this.byObject.has(c.id))
    if (!has(view.viewer) && !has(this.inFront)) this.inFront = others.find(has) ?? this.inFront
  }

  /** Shows a card large over the table. id: as for `showPreview`. */
  read(id) {
    this.closeMenu()
    this.reading = true
    this.showPreview(/^\d+$/.test(id) ? Number(id) : id)
    this.root.querySelector('.table').classList.add('reading')
  }

  stopReading() {
    this.reading = false
    this.root.querySelector('.table').classList.remove('reading')
  }

  /** To the end, or back to `top` if the player scrolled up. */
  scrollLog(top) {
    this.log.scrollTop = this.logFollows ? this.log.scrollHeight : top
    this.logTop = this.log.scrollTop
  }

  /** Makes the cards as big as their zone allows, and lets a full hand or stack overlap. */
  fit() {
    const { small } = this
    if (small) this.fitSmall()
    else this.fitLarge()
    for (const zone of this.root.querySelectorAll('.hand, .stack')) {
      const cards = [...zone.children]
      if (cards.length < 2) continue
      const each = cards[0].offsetWidth
      const room = zone.clientWidth - 12 - cards.at(-1).offsetWidth
      // A finger needs some room on each card. A hand that gets too long for it scrolls.
      const step = Math.max(small ? 30 : 0, Math.min(each + 6, room / (cards.length - 1)))
      for (const c of cards.slice(1)) c.style.marginLeft = `${step - each}px`
    }
  }

  /** The fields of cards that show. */
  get fields() {
    return [...this.root.querySelectorAll('.field')].filter(f => f.clientHeight)
  }

  /** On a small screen, the rows of a field lie next to each other as long as they have room. */
  fitSmall() {
    const fields = this.fields.map(field => {
      const size = Math.min(190, Math.max(40, field.clientHeight - 16))
      return { field, size, fits: 34, high: size }
    })
    const show = size => { for (const f of fields) f.field.style.setProperty('--front-h', `${Math.floor(f[size])}px`) }
    // Tries the middle between what fits and what does not. All fields at once, because the
    // browser lays out the whole page before it tells a size.
    while (fields.some(f => f.high - f.fits > 5)) {
      show('size')
      const full = fields.map(({ field }) => tooFull(field))
      fields.forEach((f, i) => {
        f[full[i] ? 'high' : 'fits'] = f.size
        f.size = (f.fits + f.high) / 2
      })
    }
    show('fits')
  }

  /**
   * On a large screen, few cards lie next to each other and are large, and many lie in rows. So that they
   * don't jump about, they never grow before the next turn, and there is room to tap all of them and for
   * questions that take more lines than others.
   */
  fitLarge() {
    const { turn } = this.state.view
    const lay = (field, rows, size) => {
      field.dataset.rows = rows
      field.style.setProperty('--front-h', `${Math.floor(size)}px`)
    }
    const all = this.fields.map(field => {
      const seat = field.dataset.seat
      const { clientHeight, clientWidth } = field
      const shape = `${clientWidth} ${innerHeight}`
      const last = this.sizes.get(seat)
      const old = last?.shape === shape ? last : { high: 0, low: Infinity }
      const high = Math.max(old.high, clientHeight)
      const low = Math.min(old.low, clientHeight)
      return { field, seat, old, shape, high, low, room: Math.min(clientHeight, Math.max(low, high * 0.85)) }
    })
    for (const { field, room, old } of all) {
      // The narrow fields of several opponents have no room to spare. Cards get smaller there once they are tapped.
      field.classList.toggle('measured', field.clientWidth > 2 * field.clientHeight)
      field.style.maxHeight = `${room}px`
      if (old.size) lay(field, old.rows, old.size)
    }
    // First all questions, then all changes, because the browser lays out the whole page for each question after a change.
    const fits = all.map(({ field, old }) => old.turn === turn && !tooFull(field))
    for (const { seat, old, high, low } of all) Object.assign(old, { high, low })
    const fields = all.filter((_, i) => !fits[i]).map(f => {
      const most = Math.min(innerHeight * 0.3, f.room - 28)
      // The size with two rows, the one in front and the smaller one behind it. The others are a good step away from it, or cards would change their size all the time.
      const two = Math.min(most, (f.room - 46) / 1.75)
      const sizes = []
      for (let size = two; size <= most; size *= 1.16) sizes.unshift(size)
      for (let size = two / 1.16; size > 50; size /= 1.16) sizes.push(size)
      return { ...f, sizes: [...sizes, 50], best: null }
    })
    for (const rows of ['stacked', 'pair', 'side']) {
      for (const f of fields) Object.assign(f, { from: 0, to: f.sizes.length - 1 })
      for (let open; (open = fields.filter(f => f.from < f.to)).length;) {
        for (const f of open) lay(f.field, rows, f.sizes[f.middle = (f.from + f.to) >> 1])
        const full = open.map(f => tooFull(f.field))
        open.forEach((f, i) => { f[full[i] ? 'from' : 'to'] = f.middle + (full[i] ? 1 : 0) })
      }
      for (const f of fields) {
        const size = f.sizes[f.from]
        // The rows stay as they are unless something else makes the cards larger.
        if (!f.best || size > f.best.size || (size === f.best.size && rows === f.old.rows)) f.best = { rows, size }
      }
    }
    for (const { field, seat, shape, high, low, best } of fields) {
      lay(field, best.rows, best.size)
      this.sizes.set(seat, { turn, shape, high, low, ...best })
    }
    for (const { field } of all) {
      field.classList.remove('measured')
      field.style.maxHeight = ''
    }
  }

  /** Everything of one player. */
  area(seat) {
    const { view, names, decision } = this.state
    const mine = seat === view.viewer
    const p = view.players[seat]
    const parts = [this.counters(seat), this.info(seat), this.field(seat)]
    if (mine) {
      // Whoever decides for somebody else plays their cards.
      const other = decision?.acts_for ?? null
      const cards = other === null ? view.hand : view.looking_at.filter(c => c.zone === 'hand' && c.owner === other)
      const hand = h('div.hand', { 'aria-label': other === null ? 'Your hand' : `The hand of ${names[other]}` }, cards.map(c => this.card(c, this.bottomClick(c.id))))
      // The prompt comes last, so that it knows which cards are already on the page.
      const prompt = this.prompt()
      const lesson = this.guide?.lesson(this.table)
      if (lesson) prompt.prepend(h(`p.lesson${lesson.first ? '.first' : ''}`, {}, h('strong', {}, lesson.title), symbols(this.say(lesson.text))))
      if (this.small) {
        if (this.stack) prompt.prepend(this.stack)
        prompt.append(h('button.quiet.open-panel', { title: 'Show the log and the options', 'aria-label': 'Show the log and the options', 'data-key': 'panel', onclick: () => this.setPanel(true) }, icon('menu')))
      }
      parts.push(prompt, hand)
    }
    return h(`section.area${mine ? '.mine' : ''}${seat === this.inFront ? '.front' : ''}${view.active === seat ? '.active' : ''}${p.lost ? '.lost' : ''}`, { 'aria-label': names[seat] }, parts)
  }

  /** Floating mana, poison and commander damage, as coloured circles. Mana can have its official symbol. */
  counters(seat) {
    const { players } = this.state.view
    const p = players[seat]
    const circle = (n, color, title) => h(`span.count${n ? '' : '.none'}`, { 'data-color': color, title: `${title}: ${n}` }, n ? h('b', {}, n) : null)
    const damage = Math.max(0, ...players.flatMap(q => q.commanders.map(c => c.damage[seat] ?? 0)))
    return h('div.counters', {},
      Object.entries({ ...colorNames, C: 'colorless' }).map(([s, name], i) => asSymbol(circle(p.mana[i], s, `Floating ${name} mana`), s)),
      p.poison ? circle(p.poison, 'poison', 'Poison counters, 10 lose the game') : null,
      Object.entries(p.counters ?? {}).filter(([kind]) => kind !== 'poison').map(([kind, n]) => circle(n, 'other', `${title(kind)} counters`)),
      ...standing(p, id => this.nameOf(id)).map(([sign, words]) => h('span.count', { 'data-color': 'other', title: words }, sign)),
      p.rules?.length ? circle('!', 'other', `Different for this player: ${p.rules.map(playerRule).join('; ')}`) : null,
      damage ? circle(damage, 'commander', 'Most damage from one commander, 21 lose the game') : null)
  }

  /** Name, life and the piles of cards. */
  info(seat) {
    const { view, names } = this.state
    const p = view.players[seat]
    const options = this.byPlayer.get(seat)
    const before = this.lives[seat] ?? p.life
    const flash = p.life > before ? '.gain' : p.life < before ? '.loss' : ''
    // The cards of this opponent don't show now, so the first tap gets them.
    const behind = this.small && seat !== view.viewer && seat !== this.inFront
    const onclick = behind ? () => { this.inFront = seat; this.draw(this.table) } : options && (() => this.pick(options, avatar))
    const avatar = h(`${onclick ? 'button' : 'div'}.avatar.p${seat}${flash}${options ? '.can-act' : ''}`, {
      'data-id': `p${seat}`, ...(behind && { title: `Show the cards of ${names[seat]}` }), ...(onclick && { onclick }),
    }, icon('person'), h('span.name', {}, names[seat]), h('strong.life', { title: 'Life' }, p.life))
    const exile = view.exile.filter(c => c.owner === seat)
    // Some cards let a player see the top of a library. Cards to choose from come in a window.
    const [kind] = this.state.decision ? kindOf(this.state.decision) : []
    const inWindow = id => this.byObject.has(id) || (this.ordering && this.order.cards.includes(id))
    const shown = view.looking_at.filter(c => c.zone === 'library' && c.owner === seat && (kind === 'priority' || !inWindow(c.id)))
    const piles = [
      this.pile('Library', p.library_size, shown.slice(0, 1), seat),
      h('div.hand-size', { title: `${p.hand_size} cards in hand` }, icon('hand'), p.hand_size),
      this.pile('Graveyard', p.graveyard.length, p.graveyard, seat),
      this.pile('Exile', exile.length, exile, seat),
      p.command.length ? this.pile('Command', p.command.length, p.command, seat) : null,
      p.companion ? this.pile('Companion', 1, [p.companion], seat) : null,
    ].filter(Boolean)
    const info = h('div.info', {}, avatar, h('div.piles', {}, piles))
    info.style.setProperty('--piles', piles.length - 1)
    return info
  }

  /** A pile, lying on its side like in Cockatrice. Of a library, `cards` has only the top card, if somebody shows it. */
  pile(label, count, cards, seat) {
    const closed = label === 'Library'
    const top = cards.at(-1)
    const picture = top && this.picture(top)
    const clickable = cards.some(c => this.byObject.has(c.id))
    const [kind] = this.state.decision ? kindOf(this.state.decision) : []
    // In other decisions such cards are shown in a window of their own.
    if (kind === 'priority') for (const c of cards) this.drawn.add(c.id)
    const face = !count ? null : picture ? this.image(picture) : top ? h(`span.plain.${colorClass(top)}`, {}, top.now.name) : h('span.back')
    const inside = [h('span.lying', {}, face), h('b', {}, count), h('small', {}, label)]
    const onmouseenter = e => top && this.lookAt(e, top.id)
    if (closed && !clickable) return h('div.pile-zone', { title: `${label}: ${count} cards`, onmouseenter }, inside)
    const single = closed || (label === 'Command' && count === 1)
    const el = h(`button.pile-zone${cards.some(c => this.canUse(c.id)) ? '.can-act' : ''}`, {
      title: closed ? 'Use the top card' : `Look at ${label.toLowerCase()}`, disabled: !count, 'data-id': single ? top.id : '',
      onmouseenter, ...(single && this.payable(this.byObject.get(top.id))),
      onclick: () => {
        if (single && clickable) return this.pick(this.byObject.get(top.id), el)
        this.open = { seat, label }
        this.draw(this.table)
      },
    }, inside)
    return el
  }

  /** Three rows, as in Cockatrice: lands at the player's edge, creatures in the middle of the table. */
  field(seat) {
    const { view } = this.state
    const here = this.permanents().filter(c => c.now.controller === seat && !this.hostOnTable(c))
    const creatures = here.filter(c => c.now.types.includes('creature'))
    const rest = here.filter(c => !c.now.types.includes('creature') && !isLandOnly(c))
    const row = (name, cards) => (cards.length ? h(`div.row.${name}`, {}, cards) : null)
    // Everybody's creatures lie in the middle of the table.
    const towards = rows => (seat === view.viewer ? rows : rows.reverse()).filter(Boolean)
    const behind = towards([row('rest', this.piles(rest, 4)), row('lands', this.piles(here.filter(isLandOnly), 2))])
    return h('div.field', { 'data-seat': seat }, towards([row('creatures', this.piles(creatures, 4)), behind.length ? h('div.behind', {}, behind) : null]))
  }

  /** Puts equal cards on piles of up to ten, from `least` cards on. */
  piles(cards, least) {
    const equal = new Map()
    for (const c of cards) {
      const fights = this.combat.find(a => a.attacker === c.id || a.blockers.includes(c.id))
      const key = this.permanents().some(a => a.attached_to === c.id) ? c.id : JSON.stringify([
        this.phasedOut(c), this.shownName(c), stats(c), c.now.keywords, c.now.restrictions, c.now.given, c.counters, c.damage, c.tapped, c.sick && !isLandOnly(c),
        fights ? [fights.attacker === c.id || fights.attacker, fights.blocked && fights.attacker] : null,
      ])
      equal.set(key, [...(equal.get(key) ?? []), c])
    }
    return [...equal.values()].flatMap(same => {
      const drawn = same.map(c => this.withAttachments(c))
      if (same.length < least) return drawn
      return Array.from({ length: Math.ceil(drawn.length / 10) }, (_, i) => {
        const pile = drawn.slice(i * 10, i * 10 + 10)
        return h('div.pile', {}, pile, pile.length > 3 ? h('b', {}, pile.length) : null)
      })
    })
  }

  hostOnTable(card) {
    return card.attached_to !== null && this.permanents().some(c => c.id === card.attached_to)
  }

  /** Attached cards stick out from behind their host. */
  withAttachments(card) {
    const attached = this.permanents().filter(c => c.attached_to === card.id)
    if (!attached.length) return this.card(card)
    return h('div.group', {}, attached.map(c => this.withAttachments(c)), this.card(card))
  }

  /** onclick: what a click does, if it is not one of the options. */
  card(card, onclick) {
    this.drawn.add(card.id)
    const { view } = this.state
    const options = this.byObject.get(card.id)
    const attack = this.combat.find(a => a.attacker === card.id)
    const blocks = this.combat.some(a => a.blockers.includes(card.id))
    const picture = this.picture(card)
    const mine = card.now.controller === view.viewer
    const away = this.phasedOut(card)
    const down = this.bottoming?.chosen.includes(card.id)
    const forMana = this.forMana.has(card.id)
    const usable = options ? !forMana : this.bottoming && onclick
    const classes = ['card', picture ? 'pic' : colorClass(card), card.tapped && 'tapped', attack && (mine ? 'attacking' : 'attacking.down'), blocks && 'blocking', usable && 'can-act', forMana && 'can-tap', away && 'away', down && 'leaving']
    const counters = Object.entries(card.counters).filter(([k]) => k !== 'loyalty' && k !== 'defense')
    const onTable = card.zone === 'battlefield'
    const gains = onTable ? gained(card, this.printed(card)) : []
    const state = [attack ? 'attacks' : null, blocks ? 'blocks' : null, card.tapped ? 'tapped' : null, away ? 'phased out' : null, down ? 'goes to the bottom' : null, card.damage ? `${card.damage} damage` : null]
    const el = h(`button.${classes.filter(Boolean).join('.')}`, {
      'data-id': card.id,
      'aria-label': [this.shownName(card), typeLine(card), stats(card), ...counters.map(([k, n]) => `${n} ${k}`), ...gains, ...state].filter(Boolean).join(', '),
      onclick: () => { if (this.dragged) return; this.showPreview(card.id); if (onclick) onclick(); else if (options) this.pick(options, el) },
      oncontextmenu: e => {
        e.preventDefault()
        if (this.small) return this.read(card.id)
        this.showPreview(card.id)
        if (options) this.pick(options, el, true)
      },
      ...this.payable(options),
      onpointerdown: e => { this.dragged = false; if (card.zone === 'hand' && options) this.drag(e, el, options) },
      onmouseenter: e => this.lookAt(e, card.id),
      onfocus: () => {
        this.showPreview(card.id)
        // With a mouse, a card has the focus long after the player has left it.
        if (!this.mouse) this.consider(this.castOf(options))
      },
    },
    picture ? [h('span.under', {}, card.now.name), this.image(picture)] : [
      h('span.title', {}, h('span', {}, this.shownName(card)), h('span.cost', {}, symbols(card.mana_cost))),
      h('span.type', {}, typeLine(card)),
      h('span.text', {}, symbols(card.text)),
    ],
    counters.length ? h('span.marks', {}, counters.map(([k, n]) => h('i', { 'data-kind': counterColors[k] ?? 'grey', title: k }, n))) : null,
    gains.length ? h('span.gains', {}, few(gains).map(g => h('i', {}, symbols(g)))) : null,
    down ? h('span.where', {}, 'To the bottom') : null,
    onTable && card.damage ? h('span.hurt', { title: `${card.damage} damage` }, card.damage, h('span', {}, ' damage')) : null,
    (onTable || !picture) && stats(card) ? h('b.stats', {}, onTable ? this.comparedStats(card) : stats(card)) : null)
    return el
  }

  /** A card that is in no zone of the view, from its number: what it looks like, without anything to do. */
  looseCard(number) {
    const own = this.definition(number)
    const picture = this.looks.pictures.get(pictureKey(own))
    const id = `name:${own.name}`
    return h(`button.card.${picture ? 'pic' : printedColor(own)}`, {
      'data-id': id, 'aria-label': own.name, onmouseenter: e => this.lookAt(e, id), onfocus: () => this.showPreview(id),
    }, picture ? [h('span.under', {}, own.name), this.image(picture)] : [
      h('span.title', {}, h('span', {}, own.name), h('span.cost', {}, symbols(own.cost))),
      h('span.type', {}, [...own.types, ...own.subtypes ?? []].map(title).join(' ')),
      h('span.text', {}, symbols(own.text)),
      own.types.includes('creature') ? h('b.stats', {}, `${own.power}/${own.toughness}`) : null,
    ])
  }

  /** What a click on this card of the hand does while the player chooses some for the bottom of their library, if anything. */
  bottomClick(id) {
    const { need, chosen } = this.bottoming ?? {}
    return chosen && (need === 1 || chosen.length < need || chosen.includes(id)) ? () => this.table.toggleBottom(id) : undefined
  }

  /** Drag a card from the hand to the table to use it. */
  drag(start, el, options) {
    if (start.pointerType !== 'mouse' || start.button !== 0) return
    const move = e => {
      const [x, y] = [e.clientX - start.clientX, e.clientY - start.clientY]
      if (!this.dragged && Math.hypot(x, y) < 8) return
      this.dragged = true
      el.classList.add('dragging')
      el.style.translate = `${x}px ${y}px`
    }
    const stop = e => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', stop)
      removeEventListener('pointercancel', stop)
      if (!this.dragged) return
      el.classList.remove('dragging')
      el.style.translate = ''
      this.consider(null)
      // The click event of this drag comes right after this.
      setTimeout(() => { this.dragged = false })
      if (e.type === 'pointerup' && el.isConnected && e.clientY < el.closest('.hand').getBoundingClientRect().top) this.pick(options, el)
    }
    addEventListener('pointermove', move)
    addEventListener('pointerup', stop)
    addEventListener('pointercancel', stop)
  }

  /** Power and toughness, each in green if it is better than on the printed card, and in red if it is worse or damaged. */
  comparedStats(card) {
    const { power, toughness, types } = card.now
    const printed = this.printed(card)
    if (!types.includes('creature') || !printed?.types?.includes('creature')) return stats(card)
    const part = (now, before, hurt) => h(`span${hurt || now < before ? '.worse' : now > before ? '.better' : ''}`, {}, now)
    return [part(power, printed.power), '/', part(toughness, printed.toughness, card.damage > 0)]
  }

  /** Whether power or toughness differ from the printed card. */
  changed(card) {
    const own = this.definition(card.card)
    return card.now.types.includes('creature') && (own?.power !== card.now.power || own?.toughness !== card.now.toughness)
  }

  /** For a mouse that moves onto a card, but not for a card that is drawn under a mouse at rest. */
  lookAt({ clientX, clientY }, id) {
    if (clientX === this.pointerAt?.[0] && clientY === this.pointerAt[1]) return
    this.lookedAt = performance.now()
    this.showPreview(id)
  }

  /** The definition behind "name:Shock", or null. */
  named(id) {
    const name = /^name:(.+)/.exec(id)?.[1]
    return name ? this.looks.named?.(name) ?? null : null
  }

  /** id: a card, something on the stack, or "name:Shock" for a card from the log. */
  showPreview(id) {
    this.previewId = id
    // Without the panel, the card shows over the table, on the other side of it.
    const at = this.root.querySelector(':is(.card, .pile-zone, .item):hover')?.getBoundingClientRect()
    this.preview.classList.toggle('left', Boolean(at) && at.left + at.width / 2 > innerWidth / 2)
    const card = id === null ? null : this.find(id)
    if (!card) {
      const item = this.stackItems().find(i => i.id === id)
      // What has left the stack meanwhile can still be read.
      const source = item && this.find(item.source)
      if (item) {
        const words = this.wordsOf(item)
        this.shown = { id, words, picture: words ? null : this.stackPicture(item), name: item.name, color: source ? colorClass(source) : 'grey' }
      }
      const shown = this.shown?.id === id ? this.shown : { picture: this.looks.pictures.get(String(id).replace(/^name:/, '')) }
      const { words, picture } = shown
      const named = picture || words || item ? null : this.named(id)
      this.preview.replaceChildren(...[
        named ? h(`div.big.${printedColor(named)}`, {},
          h('div.title', {}, h('strong', {}, named.name), h('span.cost', {}, symbols(named.cost))),
          h('div.type', {}, typeLine({ now: named })), h('p', {}, symbols(named.text)),
          h('b.stats', {}, named.types.includes('creature') ? `${named.power}/${named.toughness}` : '')) : null,
        named ? this.explained(named.text, named.keywords) : null,
        picture ? h('div.big.pic', {}, this.image(picture)) : null,
        words ? h(`div.big.${shown.color}`, {}, h('div.title', {}, h('strong', {}, shown.name)), h('div.type', {}, 'Ability'), h('p', {}, symbols(words))) : null,
        item && (!words || item.targets.length) ? h('p', {}, h('strong', {}, item.name), ` ${this.aims(item)}`) : null,
        item && this.manner(item) ? h('p.small', {}, this.manner(item)) : null,
        item && !words && this.chosenModes(item) ? h('p', {}, h('strong', {}, 'Chosen: '), symbols(this.chosenModes(item))) : null,
        item && (item.text ?? source?.text) && !picture && !words ? h('p.small', {}, symbols(item.text ?? source.text)) : null,
        item ? this.explained(words || (item.text ?? source?.text)) : null,
        picture || words || item || named ? null : h('p.hint', {}, 'Point at a card to read it here.'),
      ].filter(Boolean))
      return
    }
    const terms = this.explained(card.text, card.now.keywords, Object.keys(card.counters))
    const attached = this.permanents().filter(c => c.attached_to === card.id).map(c => this.shownName(c))
    const printed = card.zone === 'battlefield' ? this.printed(card) : null
    const [gains, losses] = [gained(card, printed), lost(card, printed)]
    const facts = [
      card.commander ? 'Commander' : null,
      ...(card.doors ?? []).filter(d => !d.unlocked).map(d => `Locked: ${d.name}`),
      this.state.view.players[card.now.controller]?.status?.ring_bearer === card.id ? 'Ring-bearer' : null,
      gains.length ? `Now: ${gains.join(', ')}` : null,
      losses.length ? `Now without: ${losses.join(', ')}` : null,
      card.now.keywords.length && !gains.length && !(terms && this.asPrinted(card)) ? `Has ${card.now.keywords.map(keyword).join(', ')}` : null,
      ...Object.entries(card.counters).map(([k, n]) => `${n} ${k} counter${n === 1 ? '' : 's'}`),
      chosen(card.chosen, this.state.names),
      card.damage ? `${card.damage} damage this turn` : null,
      card.tapped ? 'Tapped' : null,
      this.phasedOut(card) ? 'Phased out: for now it is as if it did not exist' : null,
      card.zone === 'battlefield' && card.sick && card.now.types.includes('creature') && !card.now.keywords.includes('haste') ? "Can't attack or use {T} yet" : null,
      attached.length ? `With ${attached.join(', ')}` : null,
      card.exiled_by && this.find(card.exiled_by) ? `Exiled with ${this.nameOf(card.exiled_by)}` : null,
      this.hostOnTable(card) ? `On ${this.nameOf(card.attached_to)}` : null,
      Number.isInteger(card.protector) ? `Protected by ${this.state.names[card.protector]}` : null,
      ...this.combat.filter(a => a.blockers.includes(card.id)).map(a => `Blocks ${this.nameOf(a.attacker)}`),
    ].filter(Boolean)
    const list = facts.length ? h('ul', {}, facts.map(f => h('li', {}, symbols(f)))) : null
    const picture = this.picture(card)
    const others = this.otherFaces(card)
    if (picture) {
      const other = others.map(f => this.looks.pictures.get(pictureKey(f))).find(p => p && p.url !== picture.url)
      this.preview.replaceChildren(h('div.big.pic', {}, this.image(picture)),
        other ? h('div.other-side', {}, this.image(other), h('small', {}, 'Other side')) : '',
        this.changed(card) ? h('p', {}, `Now ${stats(card)}`) : '', list ?? '', terms ?? '')
      return
    }
    this.preview.replaceChildren(h(`div.big.${colorClass(card)}`, {},
      h('div.title', {}, h('strong', {}, this.shownName(card)), h('span.cost', {}, symbols(card.mana_cost))),
      h('div.type', {}, typeLine(card)),
      // The two halves of a card follow below, each with its own text.
      others.length > 1 ? null : h('p', {}, symbols(card.text)),
      list,
      h('b.stats', {}, stats(card)),
      others.map(f => h('div.face', {},
        h('div.title', {}, h('strong', {}, f.name), h('span.cost', {}, symbols(f.cost))),
        h('div.type', {}, [...f.types, ...f.subtypes ?? []].map(title).join(' '), (f.power ?? null) === null ? '' : `, ${f.power}/${f.toughness}`),
        h('p', {}, symbols(f.text))))), terms ?? '')
  }

  /** What is printed on a card now. A copy of another card has that card's text. */
  printed(card) {
    const own = this.definition(card.card)
    return own?.name === card.now.name ? own : this.looks.named?.(card.now.name) ?? own
  }

  /** True if a card has no other keywords than those in its text. */
  asPrinted(card) {
    const printed = (this.printed(card)?.keywords ?? []).map(keyword).join()
    return card.now.keywords.map(keyword).join() === printed
  }

  /** What the words on a card mean, for players who don't know all of them. */
  explained(text, keywords = [], counters = []) {
    if (!this.table.settings.explain || !this.looks.explain) return null
    return termList(this.looks.explain([...keywords.map(keyword), text ?? '', ...counters.map(c => `${c} counter`)].join('. ')))
  }

  /**
   * What an ability on the stack says, without the rest of its card. Once its modes are chosen, only theirs.
   * Empty for spells, and where nobody knows which part of the card it is.
   */
  wordsOf(item) {
    if ((item.card ?? null) !== null) return ''
    const [kind] = this.state.decision ? kindOf(this.state.decision) : []
    return (item.draft && kind === 'choose_mode' ? '' : this.chosenModes(item)) || (item.own_text ?? '')
  }

  /** The words of the modes that were chosen for something on the stack, or ''. */
  chosenModes(item) {
    const modes = (item.modes ?? []).map(i => this.modeText(item, i))
    return modes.every(Boolean) ? modes.map(m => m.replace(/\.?$/, '.')).join(' ') : ''
  }

  /** What one mode of an announced spell or ability says, or ''. */
  modeText(item, index) {
    // Only what is being announced has a body.
    const all = item?.body?.modes
    return all?.[index]?.text || (modesIn(item?.own_text || item?.text, all?.length)[index] ?? '')
  }

  /** The picture of a spell, or of the permanent an ability comes from. */
  stackPicture(item) {
    const source = this.find(item.source)
    if (source) return this.picture(source)
    const own = item.card === null || item.card === undefined ? null : this.definition(item.card)
    return this.looks.pictures.get(own ? pictureKey(own) : item.name)
  }

  /** The steps of the turn. A click goes on to that step, the last one to the next turn. */
  phases() {
    const { table } = this
    const { view, decision } = this.state
    const { fullControl } = table.settings
    const plays = !table.watching
    const now = steps.indexOf(view.step)
    const canGo = Boolean(table.skipOption)
    const go = canGo && kindOf(decision)[0] === 'declare_attackers' ? 'Go on without attacking to' : 'Go on to'
    const label = name => (canGo ? `${go}: ${name}` : fullControl ? `${name}. Full control is on, so no step is skipped` : name)
    // On a small screen the stops only show when the player wants to change them.
    const open = !this.small || this.stopsOpen
    const change = () => { this.stopsOpen = !open; this.draw(table) }
    const next = canGo && view.active === view.viewer ? 'End turn' : label('Next turn')
    return h(`nav.phases${plays ? '.stops' : ''}${open ? '' : '.shut'}`, { 'aria-label': 'Steps of the turn' },
      plays ? h('div.head', { title: this.say('Stops: click next to a step, and the game always waits for you there') },
        this.small ? h('button.step', { 'aria-expanded': open, 'data-key': 'stops', onclick: change }, 'Stops') : h('span', {}, 'Stops'),
        h('span', {}, 'You'), h('span', {}, 'Opp')) : null,
      phases.map(([name, step, other]) => {
        const active = view.step === step || view.step === other
        const ahead = canGo && steps.indexOf(step) > now
        const words = ahead || fullControl ? label(name) : name
        return h('div', {},
          h(`button.step${active ? '.now' : ''}`, {
            title: words, 'aria-label': words, disabled: !ahead,
            ...(active && { 'aria-current': 'step' }), onclick: () => table.skipTo(step),
          }, icon(step)),
          // Nobody gets to act in the untap step.
          plays && step !== 'untap' ? ['mine', 'theirs'].map(whose => this.stopMark(whose, name, [step, other].filter(Boolean))) : null)
      }),
      h('div', {}, h('button.step.next', { title: next, 'aria-label': next, disabled: !canGo, onclick: () => table.skipTo() }, icon('next'))))
  }

  /** Marks these steps, which share a place on the bar, as a stop in the player's own turns or in others'. */
  stopMark(whose, name, these) {
    const { settings } = this.table
    const on = settings.stopAt[whose].includes(these[0])
    const words = `Stop in ${whose === 'mine' ? 'your' : "opponents'"} turns: ${name}`
    return h('button.stop', {
      title: `${words}${on ? ' (on)' : ''}`, 'aria-label': words, 'aria-pressed': on, 'data-key': `${whose} ${these[0]}`,
      ...this.toggle(() => {
        const others = settings.stopAt[whose].filter(s => !these.includes(s))
        settings.stopAt = { ...settings.stopAt, [whose]: on ? others : [...others, ...these] }
        this.onSettings?.()
      }),
    }, h('i'))
  }

  /**
   * For switches that also work while others play: a mouse acts at the press, because the
   * page may be drawn anew before the button is up, and then there is no click.
   */
  toggle(change) {
    const act = () => { change(); this.draw(this.table) }
    return {
      onpointerdown: e => { if (e.pointerType === 'mouse' && e.button === 0) act() },
      // Keys send a click without a press.
      onclick: e => { if (!e.detail || this.pointer !== 'mouse') act() },
    }
  }

  /** The stack from bottom to top, with what is being announced right now. */
  stackItems() {
    const { view } = this.state
    return [...view.stack, ...(view.announcing ? [{ ...view.announcing, id: 'announcing', draft: true }] : [])]
  }

  aims(item) {
    return item.targets.length ? `→ ${item.targets.map(t => this.targetName(t)).join(', ')}` : ''
  }

  /** How a spell was cast: "cast with flashback, kicker paid". */
  manner({ card, cast }) {
    if ((card ?? null) === null || !cast) return ''
    const paid = cast.paid.filter(([, n]) => n).map(([name, n]) => `${name} paid${n > 1 ? ` ${n} times` : ''}`)
    return title([cast.way && `cast with ${cast.way}`, ...paid].filter(Boolean).join(', '))
  }

  /** Folds the panel on the right away, or opens it again. */
  fold(open) {
    const words = open ? 'Fold this panel away' : 'Show the log and the options'
    return h('button.fold', { title: words, 'aria-label': words, 'aria-expanded': open, 'data-key': 'fold', onclick: () => this.setPanel(!open) }, this.small ? '✕' : open ? '▸' : '◂')
  }

  setPanel(open) {
    // On a small screen it lies over the table, and is closed until the player needs it.
    if (this.small) this.panelOpen = open
    else {
      this.table.settings.panel = open
      this.onSettings?.()
      this.onFold?.(open)
    }
    this.draw(this.table)
  }

  /** The spells and abilities of everybody that wait to happen, or null. The next one comes first, and the numbers tell the order. */
  stackZone() {
    const all = this.stackItems()
    if (!all.length) return null
    return h('div.stack', { role: 'group', 'aria-label': 'Stack', title: 'Stack: spells and abilities that wait to happen' }, all.map((s, i) => {
      // A source of damage can be gone already. Then what is left of it here stands for it.
      const gone = !this.byObject.has(s.id) && !this.find(s.source) && !all.some(other => other.id === s.source)
      const id = gone ? s.source : s.id
      const options = this.byObject.get(id)
      if (options) this.drawn.add(id)
      // There is no room for words on a small screen.
      const words = this.small ? '' : this.wordsOf(s)
      const picture = words ? null : this.stackPicture(s)
      const ability = s.triggered || (s.kind && s.kind !== 'spell')
      const source = this.find(s.source)
      const el = h(`${options ? 'button' : 'div'}.item${options ? '.can-act' : ''}${picture ? '.pic' : ''}${words ? `.words.${source ? colorClass(source) : 'grey'}` : ''}`, {
        'data-id': s.id, title: [`${s.name} ${this.aims(s)}`, this.manner(s), this.chosenModes(s)].filter(Boolean).join('. '),
        onmouseenter: e => this.lookAt(e, s.id), ...(options && { onclick: () => this.pick(options, el) }),
      },
      picture ? [h('span.under', {}, s.name), this.image(picture)] : h('span', {}, s.name),
      words ? h('p', {}, symbols(words)) : null,
      all.length > 1 ? h('b', { title: 'Order in which these happen' }, all.length - i) : null,
      h(`small.p${s.controller}`, {}, h('strong', {}, this.state.names[s.controller]), s.draft ? 'Choosing…' : ability ? 'Ability' : null))
      return el
    }).reverse())
  }

  prompt() {
    const { table } = this
    const { view, names } = this.state
    const phase = (phases.find(([, ...s]) => s.includes(view.step))?.[0] ?? title(view.step)).toLowerCase()
    const turn = h('small', {}, view.turn === 0 ? 'Before the game' : `Turn ${view.turn}, ${view.active === view.viewer && !table.watching ? 'your turn' : names[view.active]}, ${phase}${view.time ? `, ${view.time}` : ''}`)
    const { match } = table
    if (match) turn.prepend(`Game ${match.game}, ${match.wins[view.viewer]} to ${match.wins[1 - view.viewer]}. `)
    const text = message => h('p', { role: 'status' }, turn, symbols(this.say(message)))
    const { ending } = table
    if (ending?.over) {
      const back = table.after && this.endRead && h('button.quiet', { onclick: () => { this.endRead = null; this.draw(table) }, 'data-key': 'look' }, 'Hands and next cards')
      return h('div.prompt.over', {}, text(`${ending.title.replace(/!$/, '')}${/!$/.test(ending.title) ? '!' : '.'}`), h('div.buttons', {}, this.nextButtons(), back))
    }
    if (table.hit) return h('div.prompt.asking.hit', {}, text(table.hit), h('div.buttons', {}, h('button.main', { onclick: () => table.goOn(), 'data-key': 'go on' }, 'Go on')))
    const { settings } = table
    const full = settings.fullControl ? '.full' : ''
    const control = table.watching ? null : h('button.switch', {
      role: 'switch', 'aria-checked': Boolean(settings.fullControl), 'data-key': 'full control',
      title: 'While this is on, the game asks you at every chance to act and passes nothing for you. Key: F',
      ...this.toggle(() => table.setFullControl(!settings.fullControl)),
    }, h('i'), 'Full control')
    if (!table.myTurnToChoose) {
      const waits = view.waiting_for === null ? '…' : `${names[view.waiting_for]} is ${table.thinking === null ? 'playing' : 'thinking'}…`
      return h(`div.prompt${full}`, {}, ending ? null : control, text(table.note ?? waits), ending && !table.online ? h('div.buttons', {}, this.nextButtons(false)) : null)
    }

    const [kind] = kindOf(this.state.decision)
    // Of several amounts of damage, the first one is what most would do, and most like to begin.
    const main = this.plain.find(o => ['pass', 'done', 'auto_pay', 'keep', 'yes'].includes(o.choice)) ?? (['assign_damage', 'first_turn'].includes(kind) ? this.plain[0] : null)
    const buttons = this.bottoming ? this.bottomButtons() : this.sharing ? this.shareButtons() : table.fightAsked ? this.fightButtons() : this.plain.length > MANY ? [this.searchField()] : this.plain.map(o =>
      h(`button${o === main ? '.main' : ''}`, { onclick: () => (o.choice === 'keep' ? table.keepHand() : table.choose(o)) }, symbols(this.label(o))))
    if (kind === 'priority' && !settings.fullControl && !(view.active === view.viewer && view.step === 'postcombat_main' && !view.stack.length)) {
      buttons.push(h('button.quiet', { onclick: () => table.skipTo(), title: 'Only stops at your stops, when you can answer something, or have to block' }, view.active === view.viewer ? 'End turn' : 'Skip to next turn'))
    }
    const row = table.inARow.length
    if (row > 1) buttons.push(h('button.quiet', { onclick: () => table.resolveAll(), 'data-key': 'resolve all', title: 'One after the other, until something else comes up' }, `Let all ${row} resolve`))
    const { hushed, decidedBefore } = table
    if (hushed.length) {
      buttons.push(h('button.quiet', { onclick: () => table.hush(), 'data-key': 'hush',
        title: `In the turns of others, the game no longer stops for ${listed(hushed)}, unless something aims at you. Options has a button to change that` },
      `Don't ask for ${hushed.length > 2 ? `these ${hushed.length} cards` : listed(hushed)}`))
    }
    if (decidedBefore) {
      for (const o of this.plain) {
        buttons.push(h('button.quiet', { onclick: () => table.decideFrom(o), title: 'The same answer whenever this question comes again. Options has a button to change that' }, `Always ${o.choice}`))
      }
    }
    if (this.state.can_take_back) buttons.push(h('button.quiet', { onclick: () => table.takeBack() }, 'Take back'))
    const asked = text(table.error ? `${table.error}. ${this.question()}` : this.question())
    // A large screen shows these words on a card.
    const words = this.small && view.announcing && kind !== 'choose_mode' ? this.wordsOf({ ...view.announcing, draft: true }) : ''
    if (words) asked.append(h('small', {}, symbols(words)))
    const outlook = table.fightAsked || table.fightAhead
      ? h('p.outlook', { role: 'status', title: 'If nobody does anything else. What others have in their hands is not in it' }, icon('declare_attackers'), ' ') : null
    return h(`div.prompt.asking${full}`, {}, control, asked, h('div.buttons', {}, buttons), outlook)
  }

  /** Opens the window in which the player changes their deck for the next game. */
  openSide() {
    this.side ??= new Sideboarding(this.table.between, this.looks.named)
    this.draw(this.table)
  }

  /** The same after a game with another one to come. */
  matchButtons() {
    const { table } = this
    const { between, match } = table
    if (!table.nextIsMine) return [h('p', {}, `Waiting for ${listed(this.state.names.filter((_, i) => !between.ready[i]))}…`)]
    const next = match.game + 1
    const go = main => h(`button.${main ? 'main' : 'quiet'}`, { onclick: () => table.nextGame(), 'data-key': 'next' }, main ? `Go on to game ${next}` : 'Go on with the same deck')
    if (table.watching || !new Sideboarding(between).possible) return [go(true)]
    return [h('button.main', { onclick: () => this.openSide(), 'data-key': 'side' }, 'Change my deck'), go(false)]
  }

  /** What the player can do after a game. `first`: whether one of them stands out. */
  nextButtons(first = true) {
    if (this.table.ending?.next) return this.matchButtons()
    const again = this.onAgain && h('button', { onclick: this.onAgain, 'data-key': 'again' }, 'Play again')
    const all = [again, h('button', { onclick: this.onLeave, 'data-key': 'leave' }, this.next)].filter(Boolean)
    for (const [i, b] of all.entries()) b.className = first && !i ? 'main' : 'quiet'
    return all
  }

  /** How the game ended, for everybody at the table. */
  endWindow({ head, title, why, players, over, next }) {
    const close = () => { this.endRead = head; this.draw(this.table) }
    const games = n => `${n} ${n === 1 ? 'game' : 'games'}`
    const look = h('button.quiet', { onclick: close, 'data-key': 'look' }, over ? 'Look at the table' : 'Keep watching')
    return h('section.window.end', { 'aria-label': title },
      h('header', {}, h('h2', {}, head), h('button.quiet', { onclick: close, 'aria-label': 'Close' }, '✕')),
      h('p.result', {}, title), h('p', {}, why),
      h('ul', {}, players.map(({ seat, name, life, lost, words, wins }) => h(`li${lost ? '.lost' : ''}`, {},
        h(`strong.p${seat}`, {}, name), h('span', {}, wins === undefined || next ? `${life} life` : games(wins)), h('span', {}, words)))),
      over ? this.afterGame() : null,
      h('div.buttons', {}, over || !this.table.online ? this.nextButtons() : null, look))
  }

  /** Once the game is over: what the players had in hand, and what they would have drawn. */
  afterGame() {
    const { table } = this
    const after = table.after?.sort((a, b) => b.mine - a.mine)
    if (!after) return null
    const button = (label, key, seat, more) => h('button', { 'data-key': `${key} ${seat}`, onclick: () => (key === 'draw' ? table.nextCard(seat) : table.showHand(seat)), ...more }, label)
    const draw = ({ seat, name, mine, left }) => button(mine ? 'Draw a card' : `Draw for ${name}`, 'draw', seat, { disabled: !left, title: `Shows what would have come next. ${left} ${left === 1 ? 'card is' : 'cards are'} left` })
    const reveal = ({ seat, name, mine, shown }) => !shown && button(mine ? 'Reveal my hand' : `Show ${name}'s hand`, 'reveal', seat, mine && { title: 'Then everybody at the table can see your hand, and the cards that you draw here' })
    const row = (label, cards) => [h('h3', {}, label), cards.length ? h('div.cards', {}, cards.map(c => this.looseCard(c))) : h('p.small', {}, 'Nothing.')]
    return [
      // Above the cards, so that they stay where they are.
      h('div.buttons.draws', {}, after.filter(a => a.mine || a.bot).flatMap(a => [a.mine || a.shown ? draw(a) : null, reveal(a)])),
      h('div.after', {}, after.flatMap(({ name, mine, hand, next }) => [
        ...hand ? row(mine ? 'Your hand, for everybody to see' : `${name}'s hand`, hand) : [],
        ...next.length ? row(mine ? 'You would have drawn' : `${name} would have drawn`, next) : [],
      ])),
    ]
  }

  /** A mulligan ends when the player says so, and not with a click on a card. */
  bottomButtons() {
    const { need, chosen, back } = this.bottoming
    return [
      h('button.main', { onclick: () => this.table.endMulligan(), disabled: chosen.length < need, 'data-key': 'end mulligan' }, 'End mulligan'),
      back ? h('button.quiet', { onclick: () => this.table.unkeep(), title: 'To look at the whole hand again, or to take another mulligan' }, 'Back') : null,
    ]
  }

  /** Nobody fights before the player presses the first one of these. */
  fightButtons() {
    const { table } = this
    const { view, decision } = this.state
    const mine = fighters(view, decision.acts_for ?? view.viewer, this.combat).length
    const nobody = this.byObject.size ? 'No blocks' : 'Go on'
    const [some, none] = kindOf(decision)[0] === 'declare_attackers' ? ['Attack with', 'No attack'] : ['Block with', nobody]
    return [
      table.canFight ? h('button.main', { onclick: () => table.fight(), 'data-key': 'fight' }, mine ? `${some} ${mine}` : none) : null,
      table.attacks.length ? h('button.quiet', { onclick: () => table.pickAll() }, table.planned.length ? 'Add all' : 'Attack with all') : null,
      ...table.allAt.map(({ player, options }) => h('button.quiet', { onclick: () => table.pickAll(options), 'data-key': `all at ${player}` }, `All at ${this.state.names[player]}`)),
      table.planned.length ? h('button.quiet', { onclick: () => table.unplan(), title: 'Takes back the last one that you chose', 'data-key': 'undo' }, 'Undo') : null,
      table.planned.length > 1 ? h('button.quiet', { onclick: () => table.unplan(true), 'data-key': 'start over' }, this.small ? 'Clear' : 'Start over') : null,
    ]
  }

  /** Damage is shared out the way that most would do it, until the player wants something else. */
  shareButtons() {
    const { sharing, shares } = this
    const deal = h('button.main', { onclick: () => this.table.share(shares.now), 'data-key': 'deal' }, 'Deal damage')
    if (!shares.change) return [deal, h('button.quiet', { onclick: () => { shares.change = true; this.draw(this.table) }, 'data-key': 'deal' }, 'Change')]
    const step = (place, by) => {
      const moved = shift(sharing, shares.now, place, by)
      const words = `${by > 0 ? 'More' : 'Less'} for ${this.placeName(place)}`
      const change = () => {
        shares.now = moved
        this.draw(this.table)
        // The last step in one direction switches its button off.
        if (document.activeElement === document.body) this.root.querySelector(`[data-key="share ${place} ${-by}"]`).focus()
      }
      return h('button', { 'aria-label': words, title: words, disabled: !moved, 'data-key': `share ${place} ${by}`, onclick: change }, by > 0 ? '+' : '−')
    }
    return [deal, ...sharing.to.map(place => h('span.share', { role: 'group', 'aria-label': this.placeName(place) },
      step(place, -1), h('b', {}, shares.now.get(place)), step(place, 1),
      h('span', {}, this.placeName(place), sharing.need.has(place) ? h('small', {}, `destroyed by ${sharing.need.get(place)}`) : null)))]
  }

  /** For long lists, such as every card name: type a part and press Enter. */
  searchField() {
    const all = this.plain.map(o => [this.label(o), o])
    const list = h('datalist', { id: 'choices' })
    const find = text => {
      const wanted = text.trim().toLowerCase()
      const starts = all.filter(([l]) => l.toLowerCase().startsWith(wanted))
      return starts.length ? starts : all.filter(([l]) => l.toLowerCase().includes(wanted))
    }
    const show = () => list.replaceChildren(...find(input.value).slice(0, 50).map(([value]) => h('option', { value })))
    const take = e => {
      e.preventDefault()
      const found = input.value.trim() ? find(input.value) : []
      const exact = found.find(([l]) => l.toLowerCase() === input.value.trim().toLowerCase())
      if (exact || found.length === 1) return this.table.choose((exact ?? found[0])[1])
      input.setCustomValidity(found.length ? 'Several match. Pick one from the list.' : 'Nothing with that name.')
      input.reportValidity()
    }
    const input = h('input', { type: 'search', placeholder: 'Type to search', 'aria-label': this.question(), oninput: () => { input.setCustomValidity(''); show() } })
    input.setAttribute('list', 'choices')
    show()
    return h('form.search', { onsubmit: take, noValidate: true }, input, list, h('button.main', {}, 'Choose'))
  }

  /** Windows over the table: an opened pile, and cards to choose from that lie nowhere on it. */
  windows() {
    const { view, names } = this.state
    const box = (label, body, onclose) => h('section.window', { 'aria-label': label },
      h('header', {}, h('h2', {}, label), onclose ? h('button.quiet', { onclick: onclose, 'aria-label': 'Close' }, '✕') : null),
      h('div.cards', {}, body))
    const found = []
    // Drawn anew here: a pile only shows its top card.
    const elsewhere = [...this.byObject].filter(([id]) => !this.drawn.has(id) && !this.forMana.has(id))
    // What the player looks at as well, without a choice of it.
    const [kind] = this.state.decision && this.table.myTurnToChoose ? kindOf(this.state.decision) : []
    const seen = ['pick', 'look', 'choose_pile', 'may'].includes(kind) ? view.looking_at.filter(c => !this.drawn.has(c.id) && !this.byObject.has(c.id)) : []
    if (elsewhere.length || seen.length) {
      // Copies of a card in the same place are the same choice, so one stands for all.
      const same = new Map()
      for (const [id, options] of elsewhere) {
        const card = this.find(id)
        const key = card ? `${card.card} ${card.zone} ${card.owner}` : id
        same.set(key, { card, options, count: (same.get(key)?.count ?? 0) + 1 })
      }
      found.push(box(this.question(), [...same.values()].flatMap(({ card, options, count }) => {
        if (!card) return options.map(o => h('button', { onclick: () => this.table.choose(o) }, this.label(o)))
        return h('div.same', {}, this.card(card), count > 1 ? `${count} of these` : null)
      }).concat(seen.map(c => this.card(c)))))
    }
    if (this.ordering) found.push(this.orderWindow())
    if (this.open) {
      const { seat, label } = this.open
      const p = view.players[seat]
      const cards = { Graveyard: p.graveyard, Exile: view.exile.filter(c => c.owner === seat), Command: p.command, Companion: p.companion ? [p.companion] : [] }[label]
      const close = () => { this.open = null; this.draw(this.table) }
      if (cards.length) found.push(box(`${label === 'Command' ? 'Command zone' : label} of ${names[seat]}`, [...cards].reverse().map(c => this.card(c)), close))
      else this.open = null
    }
    const { ending } = this.table
    if (!this.table.nextIsMine) this.side = null
    if (this.side) found.unshift(this.sideboarding())
    else if (ending && this.endRead !== ending.head) found.unshift(this.endWindow(ending))
    return found.length ? h('div.windows', {}, found) : null
  }

  /** Between two games of a match. */
  sideboarding() {
    const { table, side } = this
    return sideWindow({
      side, game: table.match.game + 1, error: table.error && `${title(table.error)}.`,
      hint: this.say('Click a card to move one copy of it to the other side. Others only see how many cards your sideboard has.'),
      onGo: deck => table.nextGame(deck),
      onMove: () => { table.error = null },
      onBack: () => { this.side = null; table.error = null; this.draw(table) },
      onPoint: (e, name) => this.lookAt(e, `name:${name}`),
    })
  }

  /** Cards that go into a library: the player drags them into order, or away, and confirms once. */
  orderWindow() {
    const { top, away, place, bottom } = this.order
    const one = top.length + away.length === 1
    const owner = this.find([...top, ...away][0]).owner
    const whose = owner === this.state.view.viewer ? 'your' : `${this.state.names[owner]}'s`
    const zone = (name, label, hint, ids) => {
      const el = h('section.zone', { 'data-zone': name, 'aria-label': label },
        h('p', {}, h('strong', {}, label), hint ? ` ${hint}` : null),
        h('div.cards', {}, ids.map((id, i) => this.orderSlot(id, name, i, ids.length))))
      // A zone that loses a row of cards must not pull the other one away from under the mouse.
      if (this.held !== null) el.style.minHeight = `${this.heights[name]}px`
      return el
    }
    return h('section.window.order', { 'aria-label': this.question() },
      h('header', {}, h('h2', {}, this.question())),
      bottom
        ? zone('top', `On the bottom of ${whose} library`, '(the right card is the lowest)', top)
        : zone('top', `On top of ${whose} library`, one ? '' : '(the left card is the top one)', top),
      place ? zone('away', place === 'bottom' ? `On the bottom of ${whose} library` : `In ${whose} graveyard`, place === 'bottom' && !one ? '(the right card is the lowest)' : '', away) : null,
      h('footer', {},
        h('p.small', {}, 'Drag the cards, or use the buttons.'),
        h('button.main', { onclick: () => this.confirmOrder(), 'data-key': 'confirm' }, 'Confirm')))
  }

  /** One of those cards, with buttons that do the same as dragging it. */
  orderSlot(id, zone, i, n) {
    const { place } = this.order
    const other = zone === 'top' ? 'away' : 'top'
    const move = (to, at) => () => { this.moveInOrder(id, to, at); this.drawOrder() }
    const across = place && move(other, Infinity)
    const card = this.card(this.find(id), across)
    const where = { top: 'on top', bottom: 'for the bottom', graveyard: 'for the graveyard' }[zone === 'top' ? 'top' : place]
    card.setAttribute('aria-label', `${card.getAttribute('aria-label')}. Number ${i + 1} of ${n} ${where}`)
    card.dataset.key = `order ${id}`
    card.addEventListener('pointerdown', e => this.dragInOrder(e, id))
    card.addEventListener('keydown', e => {
      const go = { ArrowLeft: i > 0 && move(zone, i - 1), ArrowRight: i < n - 1 && move(zone, i + 1), ArrowDown: zone === 'top' && across, ArrowUp: zone === 'away' && across }[e.key]
      if (!go) return
      e.preventDefault()
      go()
    })
    const name = this.nameOf(id)
    const button = (sign, label, key, onclick) => h('button', { title: label, 'aria-label': `${name}: ${label}`, 'data-key': `${key} ${id}`, disabled: !onclick, ...(onclick && { onclick }) }, sign)
    return h(`div.slot${this.held === id ? '.held' : ''}`, { 'data-slot': id }, card, h('div.moves', {},
      button('◀', 'To the left', 'left', i > 0 && move(zone, i - 1)),
      place ? button(zone === 'top' ? title(place) : 'Top', zone === 'top' ? `To the ${place}` : 'Back on top', 'across', across) : null,
      button('▶', 'To the right', 'right', i < n - 1 && move(zone, i + 1))))
  }

  moveInOrder(id, zone, at) {
    const { order } = this
    for (const z of ['top', 'away']) order[z] = order[z].filter(x => x !== id)
    order[zone].splice(at, 0, id)
  }

  /** Draws only that window anew, and leaves the focus where it was. */
  drawOrder() {
    const old = this.root.querySelector('.window.order')
    if (!old) return
    const [kind, id] = (document.activeElement?.dataset.key ?? '').split(' ')
    old.replaceWith(this.orderWindow())
    const find = key => this.root.querySelector(`.order [data-key="${key}"]:enabled`)
    if (id) (find(`${kind} ${id}`) ?? find(`order ${id}`))?.focus({ preventScroll: true })
  }

  confirmOrder() {
    this.open = null
    this.table.putBack(this.order.top, this.order.away)
  }

  /** The place for a card that is held here: the nearest zone, before the first card that lies further on. */
  placeAt(x, y, id) {
    const far = ({ left, right, top, bottom }) => Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom))
    const [zone] = [...this.root.querySelectorAll('[data-zone]')].sort((a, b) => far(a.getBoundingClientRect()) - far(b.getBoundingClientRect()))
    const before = [...zone?.querySelectorAll('.slot') ?? []].filter(el => {
      const r = el.getBoundingClientRect()
      return el.dataset.slot !== String(id) && (y > r.bottom || (y >= r.top && x > r.left + r.width / 2))
    })
    return zone && [zone.dataset.zone, before.length]
  }

  /** Mouse, pen or finger. The other cards make room while this one is on its way. */
  dragInOrder(start, id) {
    this.dragged = false
    if (start.button !== 0 || this.held !== null) return
    const { order } = this
    const before = { top: order.top, away: order.away }
    const box = start.currentTarget.getBoundingClientRect()
    let ghost = null
    const move = e => {
      if (e.pointerId !== start.pointerId || this.order !== order || !this.ordering) return
      const [x, y] = [e.clientX - start.clientX, e.clientY - start.clientY]
      if (!ghost) {
        if (Math.hypot(x, y) < 8) return
        this.dragged = true
        this.held = id
        this.heights = Object.fromEntries([...this.root.querySelectorAll('[data-zone]')].map(z => [z.dataset.zone, z.offsetHeight]))
        // What the finger or the mouse has touched is drawn anew on the way, this is not.
        this.root.setPointerCapture(e.pointerId)
        ghost = h('div.ghost', { inert: true }, this.card(this.find(id)))
        Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top}px` })
        ghost.style.setProperty('--card-h', `${box.height}px`)
        document.body.append(ghost)
        this.drawOrder()
      }
      ghost.style.translate = `${x}px ${y}px`
      const [zone, at] = this.placeAt(e.clientX, e.clientY, id) ?? []
      if (!zone || order[zone][at] === id) return
      this.moveInOrder(id, zone, at)
      this.drawOrder()
    }
    const stop = e => {
      if (e.type === 'keydown' ? e.key !== 'Escape' : e.pointerId !== start.pointerId) return
      for (const [type, f] of Object.entries(heard)) removeEventListener(type, f)
      if (!ghost) return
      ghost.remove()
      this.held = null
      if (e.type !== 'pointerup') Object.assign(order, before)
      this.drawOrder()
      // The click event of this drag comes right after this.
      setTimeout(() => { this.dragged = false })
    }
    const heard = { pointermove: move, pointerup: stop, pointercancel: stop, keydown: stop }
    for (const [type, f] of Object.entries(heard)) addEventListener(type, f)
  }

  /** A line for the log: names of players have their colour, and names of cards show their picture. */
  line(text) {
    const { names } = this.state
    // In a game on a server, the pictures come one after the other.
    if (this.linkedCards !== this.looks.pictures.size) {
      this.linkedCards = this.looks.pictures.size
      const cards = [...this.looks.pictures.keys()].filter(k => !k.startsWith('token '))
      const safe = [...names, ...cards].sort((a, b) => b.length - a.length).map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      this.linked = new RegExp(`(?<![\\p{L}\\d])(${safe.join('|')})(?![\\p{L}\\d])`, 'u')
    }
    return text.split(this.linked).map((part, i) => {
      if (i % 2 === 0) return part
      const seat = names.indexOf(part)
      return seat >= 0 ? h(`strong.p${seat}`, {}, part) : h('span.link', { 'data-id': `name:${part}`, onmouseenter: e => this.lookAt(e, `name:${part}`) }, part)
    })
  }

  /** In the player's turn: what the others did since the last one. */
  news() {
    const { table } = this
    const { view } = this.state
    if (view.active !== view.viewer || view.result || table.watching || this.newsRead === view.turn) return null
    const lines = table.news.lines()
    if (!lines.length) return null
    const close = () => { this.newsRead = view.turn; this.draw(table) }
    const title = table.news.again ? 'Since your last turn' : 'Before your first turn'
    return h('section.news', { 'aria-label': title },
      h('header', {}, h('h2', {}, title), h('button.quiet', { onclick: close, 'aria-label': 'Close', 'data-key': 'news' }, '✕')),
      h('ul', {}, lines.map(l => h('li', {}, this.line(table.withNames(l))))))
  }

  /** The log of the whole game. */
  messages() {
    const lines = []
    for (const text of this.table.log.slice(-500)) {
      if (lines.at(-1)?.text === text) lines.at(-1).times++
      else lines.push({ text, times: 1 })
    }
    return h('ol.log', { 'aria-label': 'Game log' }, lines.map(({ text, times }) =>
      text.startsWith('---')
        ? h('li.turn', {}, text.replaceAll('---', '').trim())
        : h('li', {}, this.line(text), times > 1 ? h('b', {}, ` ×${times}`) : null)))
  }

  tools() {
    const { settings } = this.table
    const { view } = this.state
    const option = (value, label, current) => h('option', { value, selected: value === String(current) }, label)
    const changed = () => { this.onSettings?.(); this.table.run() }
    const check = (key, label) => h('label', {}, h('input', { type: 'checkbox', checked: settings[key], onchange: e => { settings[key] = e.target.checked; changed() } }), ` ${label}`)
    const { match } = this.table
    const leave = this.table.watching || (match ? match.result : view.result || view.players[view.viewer].lost)
    // The bar above such a game has what is missing here.
    const { online } = this.table
    return h('div.tools', {},
      this.looks.failed ? h('p.problem', {}, 'The card pictures did not load here. Open this file in your normal browser, with internet.') : null,
      h('details', { open: this.optionsOpen },
        h('summary', { onclick: () => { this.optionsOpen = !this.optionsOpen } }, 'Options'),
        h('label', {}, 'Ask me ', h('select', { disabled: settings.fullControl, title: settings.fullControl ? 'Full control is on, so you are asked everything' : '', onchange: e => { settings.stops = e.target.value; changed() } },
          option('useful', 'at useful moments', settings.stops),
          option('possible', 'whenever I can act', settings.stops),
          option('always', 'at every step', settings.stops))),
        online ? null : h('label', {}, 'Speed ', h('select', { onchange: e => { settings.delay = Number(e.target.value); this.onSettings?.() } },
          option('900', 'slow', settings.delay), option('400', 'normal', settings.delay), option('0', 'instant', settings.delay))),
        check('endTurn', 'Wait for “End turn” in my turns'),
        // A server does not wait for one player, so this is for games on this computer.
        online ? null : check('hits', 'Stop when something hits me'),
        check('autoPay', 'Pay mana for me'),
        this.table.unasked.length ? h('button.quiet', { onclick: () => { this.table.askAgain(); this.draw(this.table) }, title: `Now it is not about: ${this.table.unasked.join('; ')}` }, 'Ask me about everything again') : null,
        check('sounds', 'Sounds'),
        check('explain', 'Explain the words on cards'),
        Object.keys(this.table.guests).length ? check('reasons', 'Show what the AI thinks') : null,
        // It holds all hidden cards, so a server hands it out after the game.
        online && !(match ? match.result : view.result) ? null : h('button.quiet', { onclick: this.onSave, title: 'A file that replays this game, for bug reports' }, 'Save record'),
        this.looks.credit ? h('p.small', {}, this.looks.credit) : null),
      online ? null : leave ? h('button.quiet', { onclick: this.onLeave }, 'Leave') : h('button.quiet', { onclick: () => this.concede(), 'data-key': 'concede' }, this.table.between ? 'Concede the match' : 'Concede'))
  }

  async concede() {
    const { table } = this
    const { match, between } = table
    const others = this.state.view.players.filter(p => !p.lost).length > 2
    if (this.small) this.setPanel(false)
    const what = between ? await ask('Concede the match?', 'You lose it without another game, and there is no way back.', [['Concede', 'match']])
      : match ? await ask('Concede?', 'You can lose only this game, or the whole match. There is no way back.', [['This game', 'game'], ['The whole match', 'match']])
        : await ask('Concede this game?', `You lose it, and there is no way back.${others ? ' The others play on without you.' : ''}`, [['Concede', 'game']])
    // The game goes on behind the question, and can be over by now.
    if (what === 'match' && !table.match.result) table.concedeMatch()
    else if (what === 'game' && !table.ending) table.concede()
  }

  /** While the player chooses a target, an arrow goes to the one under the mouse. */
  pointAt({ target }) {
    const id = (this.targeting && !this.small && target.closest('.can-act')?.dataset.id) || null
    if (id === this.pointed) return
    this.pointed = id
    this.drawArrows()
  }

  /** Arrows from blockers to attackers, and from spells and attackers to what they aim at. */
  drawArrows() {
    if (!this.arrows?.isConnected) return
    const { view } = this.state
    const make = (tag, attributes) => {
      const el = document.createElementNS('http://www.w3.org/2000/svg', tag)
      for (const [k, v] of Object.entries(attributes)) el.setAttribute(k, v)
      return el
    }
    this.arrows.replaceChildren()
    const spot = id => {
      let el = this.root.querySelector(`.board [data-id="${id}"], .stack [data-id="${id}"]`)
      // On a small screen, a card of an opponent who is not in front is somewhere behind the name.
      if (el && !el.getClientRects().length) el = this.root.querySelector(`.avatar.p${this.find(id)?.now.controller}`)
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    }
    const arrow = (from, to, kind) => {
      const a = spot(from)
      const b = spot(to)
      if (!a || !b) return
      // Bends a little to the side. The head points along the end of the curve.
      const c = { x: (a.x + b.x) / 2 + (b.y - a.y) / 8, y: (a.y + b.y) / 2 - (b.x - a.x) / 8 }
      const angle = Math.atan2(b.y - c.y, b.x - c.x)
      const at = (back, side) => `${b.x - back * Math.cos(angle) - side * Math.sin(angle)},${b.y - back * Math.sin(angle) + side * Math.cos(angle)}`
      const group = make('g', { class: kind })
      group.append(
        make('path', { d: `M${a.x},${a.y} Q${c.x},${c.y} ${at(16, 0)}` }),
        make('polygon', { points: `${at(0, 0)} ${at(20, 11)} ${at(20, -11)}` }))
      this.arrows.append(group)
    }
    const key = t => (t.player !== undefined ? `p${t.player}` : t.object)
    for (const a of this.combat) {
      for (const b of a.blockers) arrow(b, a.attacker, 'block')
      // With one opponent it is clear who is attacked.
      if (view.players.length > 2 || a.defender.object !== undefined) arrow(a.attacker, key(a.defender), 'aim')
    }
    for (const s of this.stackItems()) for (const t of s.targets) arrow(s.id, key(t), 'aim')
    if (this.pointed) arrow('announcing', this.pointed, 'aim')
  }
}
