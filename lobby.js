// The screens around a game with others: finding a room, and the lobby where everybody gets ready.
// Names come from strangers. h() never reads text as HTML.
import { adviceFor, wordsFor } from './deck-import.js'
import { Online } from './online.js'
import { sentence } from './online-table.js'
import { packs } from './packs/index.js'
import { save, saved, tabStorage } from './storage.js'
import { h } from './view.js'

const OWN = 'own'
/** More than any real deck, and less than the server takes in one message. */
const LONGEST_LIST = 20_000
const CREDIT = 'Unofficial fan project, not affiliated with Wizards of the Coast.'

const clocks = [
  ['no time limit', null],
  ['15 s each time, 5 min in reserve', { free_s: 15, reserve_s: 300 }],
  ['30 s each time, 10 min in reserve', { free_s: 30, reserve_s: 600 }],
  ['60 s each time, 20 min in reserve', { free_s: 60, reserve_s: 1200 }],
]
const speeds = [['slow', 900], ['normal', 400], ['instant', 0]]

/** A page that came over http or https may be from the game server itself. */
const servedBy = /^https?:$/.test(location.protocol) ? location.host : ''

export const connect = (address, key) =>
  new Online(address, { client: 'browser page', key, secure: location.protocol === 'https:', storage: tabStorage })

/** Copies text, also on pages without https, where browsers have no clipboard for pages. */
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const field = h('textarea', { value: text, readOnly: true })
    const parent = document.querySelector('dialog[open]') ?? document.body
    parent.append(field)
    field.select()
    const done = document.execCommand('copy')
    field.remove()
    return done
  }
}

export function copyButton(label, text) {
  const button = h('button.quiet', {
    type: 'button',
    onclick: async () => {
      button.textContent = await copy(text()) ? 'Copied' : 'Please copy it by hand'
      setTimeout(() => { button.textContent = label }, 1800)
    },
  }, label)
  return button
}

/** A button loses the focus while it is disabled. Gives it back, unless the player went on to something else. */
export const refocus = button => { if (document.activeElement === document.body) button.focus({ preventScroll: true }) }

/** Asks in a dialog. `answers` are pairs of a label and a value. Resolves to the value, or null without an answer. */
export function ask(title, text, answers) {
  return new Promise(done => {
    let answer = null
    const box = h('dialog', { onclose: () => { box.remove(); done(answer) } },
      h('h2', {}, title), h('p', {}, text),
      h('div.buttons', {}, answers.map(([label, value]) => h('button', { type: 'button', onclick: () => { answer = value; box.close() } }, label)),
        h('button.main', { type: 'button', autofocus: true, onclick: () => box.close() }, 'Cancel')))
    document.body.append(box)
    box.showModal()
  })
}

/** The code in what somebody typed or pasted, which can be a whole link. */
const codeIn = text => new URLSearchParams(text.split('#')[1] ?? '').get('room') ?? text

/**
 * The screen to find a room.
 * modes: the buttons to change between playing alone and with others.
 * problem: why the player is here again, or ''.
 * onSeat(online): called with a connection that has a seat.
 */
export function joinScreen({ modes, problem = '', onSeat }) {
  const link = new URLSearchParams(location.hash.slice(1))
  const input = (name, props) => h('input', { name, autocomplete: 'off', spellcheck: false, ...props })
  const address = input('address', {
    size: 26, placeholder: 'such as 192.168.1.5:7777',
    value: link.get('server') ?? (link.has('room') && servedBy ? servedBy : saved('online-address') ?? servedBy),
  })
  const name = input('name', { size: 16, maxLength: 24, placeholder: 'Player', value: saved('online-name') ?? '' })
  const code = input('code', { size: 10, placeholder: 'KXP7QD', value: link.get('room') ?? '', 'aria-label': 'Code of the room' })
  const key = input('key', { size: 16, type: 'password' })
  const keyField = h('label', { hidden: true }, "The server's key ", key)
  const note = h('p.problem', { role: 'alert' }, problem)

  const enter = async (button, how) => {
    note.textContent = ''
    const label = button.textContent
    for (const b of [join, make]) b.disabled = true
    button.textContent = 'Connecting…'
    let online
    try {
      online = connect(address.value, key.value)
      save('online-address', address.value.trim())
      save('online-name', name.value.trim())
      await how(online, name.value.trim() || 'Player')
      onSeat(online)
    } catch (e) {
      online?.close()
      if (e.code === 'key') keyField.hidden = false
      note.textContent = `${sentence(e)}.`
      button.textContent = label
      for (const b of [join, make]) b.disabled = false
      if (e.code === 'key') key.focus()
    }
  }
  const join = h('button', { type: 'button', onclick: () => enter(join, (online, called) => online.join(codeIn(code.value), called)) }, 'Join')
  const make = h('button', { type: 'button', onclick: () => enter(make, (online, called) => online.create(called, saved('online-options') ?? {})) }, 'Make a room')
  // With a code, joining is what Enter does.
  const offer = () => {
    join.classList.toggle('main', Boolean(code.value))
    make.classList.toggle('main', !code.value)
  }
  offer()
  code.addEventListener('input', offer)
  const screen = h('div.start', {
    onkeydown: e => { if (e.key === 'Enter' && e.target.matches('input')) (code.value && e.target !== key ? join : make).click() },
  },
    h('h1', {}, 'OpenMagic Stack test table'), modes,
    h('p', {}, 'Play with two to six people, with bots in free seats. One of you makes a room and gives its code to the others.'),
    h('div.fields', {}, h('label', {}, 'Server ', address), h('label', {}, 'Your name ', name)),
    h('div.ways', {},
      h('section', {}, h('h2', {}, 'Somebody gave you a code'), h('div.fields', {}, code, join)),
      h('section', {}, h('h2', {}, 'You start'), h('div.fields', {}, make, keyField))),
    note,
    h('p.small', {}, 'This needs a game server, which one of you runs: ',
      h('a', { href: 'https://github.com/Xioshiva/openmagic-stack-online', target: '_blank', rel: 'noreferrer' }, 'openmagic-stack-online'),
      '. There are no accounts. The server knows your name, your deck and what you write here.'),
    h('p.small', {}, CREDIT))
  // Whoever comes with a link has only to say who they are.
  if (link.has('room')) setTimeout(() => (name.value ? join : name).focus())
  return screen
}

/** The decks to choose from in this format: [{pack, name, list}]. */
function decksFor(format, cardSet) {
  return Object.entries(packs).filter(([id]) => id === 'starter' || cardSet !== 'starter').flatMap(([, pack]) =>
    Object.entries((format?.commander ? pack.commander : pack.decks) ?? {}).map(([name, list]) => ({ pack: pack.name, name, list })))
}

const options = (decks, last) => [
  ...[...new Set(decks.map(d => d.pack))].map(pack => {
    const group = h('optgroup', { label: pack })
    group.append(...decks.flatMap((d, i) => (d.pack === pack ? [h('option', { value: i }, d.name)] : [])))
    return group
  }), ...last]

/** A link that opens this page with the code filled in, if it came from a server. */
function linkTo({ url, seat }) {
  if (!servedBy) return null
  const { host } = new URL(url)
  const link = new URL(location.href)
  link.hash = new URLSearchParams({ room: seat.room, ...(host !== servedBy && { server: host }) })
  return link.href
}

/** What is special about a player, as pairs of a sign and what it means. */
function signsFor(seat) {
  if (seat.kind === 'bot') return [['bot', 'A bot']]
  if (seat.kind === 'free') return []
  return [
    seat.left ? ['left', 'Left the game'] : !seat.connected && ['away', 'Not connected at the moment'],
    seat.stand_in && ['bot plays', 'A bot decides for this player at the moment'],
  ].filter(Boolean)
}

export const signsOf = seat => signsFor(seat).map(([word, title]) => h(`span.sign${word === 'bot' ? '' : '.now'}`, { title }, word))

export class Lobby {
  /** parts: elements that the lobby shows, and that live longer: {chat, voice}. readList: see main.js. */
  constructor(online, { chat, voice, readList, onLeave }) {
    this.online = online
    this.readList = readList
    const { welcome } = online
    /** The list that the server has, and the one that the player wrote. */
    this.sent = null
    this.own = saved('online-deck')?.own ?? ''
    const select = (name, props) => h('select', { name, ...props })

    const code = online.seat.room
    const link = linkTo(online)
    this.seats = h('ul.seats')
    this.botDeck = select('bot-deck', { 'aria-label': "The bot's deck" })
    this.addBot = h('button', { type: 'button', onclick: () => this.putBot() }, 'Add a bot')
    this.bots = h('div.fields', {}, this.addBot, h('label', {}, 'with ', this.botDeck))

    this.deck = select('deck', { 'aria-label': 'Your deck', onchange: () => { this.showDeck(); this.changeDeck() } })
    this.list = h('textarea', {
      name: 'list', rows: 9, spellcheck: false, maxLength: LONGEST_LIST, 'aria-label': 'Your deck: card list',
      placeholder: 'Paste a list, as Moxfield, MTGTop8, Archidekt, Arena and others write it:\n\nCommander\n1 Name of a card\n\nDeck\n30 Forest\n…', oninput: () => { this.own = this.list.value; this.changeDeck() },
    })
    this.told = h('p.small', { role: 'status' })
    this.problems = h('ul.problem', { role: 'alert' })
    this.ready = h('button', { type: 'button', onclick: () => this.getReady() })

    const change = key => e => this.setOptions({ [key]: JSON.parse(e.target.value) })
    this.format = select('format', { onchange: change('format') })
    this.format.append(...welcome.formats.map(f => h('option', { value: JSON.stringify(f.id) }, f.name)))
    this.count = select('seats', { onchange: change('seats') })
    this.clock = select('clock', { onchange: change('clock') })
    this.pace = select('pace', { onchange: change('pace_ms') })
    this.locked = h('input', { type: 'checkbox', name: 'locked', onchange: e => this.setOptions({ locked: e.target.checked }) })
    this.rules = h('fieldset', {}, h('legend', {}, 'Rules of this room'), h('div.fields', {},
      h('label', {}, 'Deck rules ', this.format), h('label', {}, 'Seats ', this.count), h('label', {}, 'Time limit ', this.clock),
      h('label', {}, 'Bots play ', this.pace), h('label', {}, this.locked, ' Nobody else can come in')))

    this.start = h('button', { type: 'button', onclick: () => this.act('start') }, 'Start the game')
    this.waits = h('p', { role: 'status' })
    this.problem = h('p.problem', { role: 'alert' })

    this.element = h('div.lobby', {},
      h('header', {},
        h('div', {}, h('h1', {}, 'Room ', h('output.code', { title: 'The code of this room' }, code)), h('p.small', {}, 'Whoever has this code can join.')),
        h('div.buttons', {}, copyButton('Copy the code', () => code), link ? copyButton('Copy a link', () => link) : null,
          h('button.quiet', { type: 'button', onclick: onLeave }, 'Leave the room'))),
      h('div.main-part', {},
        h('section', {}, this.seats, this.bots),
        h('fieldset', {}, h('legend', {}, 'Your deck'), h('div.fields', {}, this.deck, this.ready), this.problems, this.list, this.told),
        this.rules,
        h('div.fields.go', {}, this.start, this.waits), this.problem),
      h('aside', {}, chat, voice))
    this.update(online.room)
  }

  get deckRules() {
    return this.online.welcome.formats.find(f => f.id === this.online.room.options.format)
  }

  update(room) {
    const host = room.host === room.you
    const me = room.seats[room.you]
    const others = room.seats.filter(s => s.kind === 'player' && !s.ready).map(s => (s === me ? 'you' : s.name))
    const taken = room.seats.filter(s => s.kind !== 'free').length

    const { key } = document.activeElement?.dataset ?? {}
    this.seats.replaceChildren(...room.seats.map((s, i) => this.seat(s, i, room)))
    if (key) this.seats.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus()

    this.bots.hidden = !host
    this.addBot.disabled = taken === room.seats.length
    this.fillDecks(room.options.format)
    this.ready.textContent = me.ready ? 'Not ready after all' : 'I am ready'
    this.ready.classList.toggle('main', !me.ready)
    this.showRules(room.options, host, taken)
    this.start.hidden = !host
    this.start.disabled = taken < 2 || others.length > 0
    this.start.classList.toggle('main', me.ready)
    this.waits.textContent = taken < 2 ? `A game needs two players. Wait for somebody${host ? ', or add a bot' : ''}.`
      : others.length ? `Not ready yet: ${others.join(', ')}.`
      : host ? 'Everybody is ready.' : `Everybody is ready. ${room.seats[room.host]?.name} starts the game.`
  }

  seat(s, i, room) {
    const host = room.host === room.you
    const who = s.kind === 'free' ? h('span.small', {}, 'Free seat') : h(`strong.name.p${i}`, { 'data-voice': i }, s.name)
    const deck = s.deck && [s.deck.name, `${Number(s.deck.cards)} cards`].filter(Boolean).join(', ')
    const remove = async () => {
      if (s.kind === 'player' && !await ask(`Remove ${s.name}?`, 'They can come in again with the code, unless you lock the room.', [['Remove', true]])) return
      this.act('free', { seat: i })
    }
    return h('li', {}, who,
      i === room.you ? h('span.small', {}, 'you') : null, i === room.host ? h('span.small', {}, 'host') : null, signsOf(s),
      h('span.deck.small', {}, deck ?? (s.kind === 'player' ? 'no deck yet' : '')),
      s.kind === 'player' ? h(`span.state${s.ready ? '.yes' : ''}`, {}, s.ready ? 'ready' : 'not ready') : null,
      host && i !== room.you && s.kind !== 'free' ? h('button.quiet', { type: 'button', 'data-key': `remove ${i}`, 'aria-label': `Remove ${s.name}`, onclick: remove }, 'Remove') : null)
  }

  // ---- Decks ----

  fillDecks(format) {
    if (this.filledFor === format) return
    this.filledFor = format
    this.decks = decksFor(this.deckRules, this.online.welcome.card_set)
    this.deck.replaceChildren(...options(this.decks, [h('option', { value: OWN }, 'My own list')]))
    this.botDeck.replaceChildren(...options(this.decks, [h('option', { value: OWN }, 'the list below')]))
    const last = this.decks.findIndex(d => d.name === saved('online-deck')?.name)
    this.deck.value = last >= 0 ? last : this.own || !this.decks.length ? OWN : 0
    // Not the same deck for everybody.
    this.botDeck.selectedIndex = Math.min(1, this.decks.length)
    this.showDeck()
  }

  showDeck() {
    const known = this.decks[this.deck.value]
    this.list.readOnly = Boolean(known)
    this.list.value = known?.list ?? this.own
    this.told.replaceChildren()
  }

  /** Whoever changes their deck is not ready any more. */
  changeDeck() {
    this.problems.replaceChildren()
    const { room } = this.online
    if (room.seats[room.you].ready) this.act('ready', { ready: false })
  }

  async getReady() {
    const { room } = this.online
    if (room.seats[room.you].ready) return this.act('ready', { ready: false })
    this.ready.disabled = true
    this.problems.replaceChildren()
    const known = this.decks[this.deck.value]
    const name = known?.name ?? ''
    try {
      const list = known?.list ?? await this.ownList()
      if (!list.trim()) throw new Error('write down your cards first, one line for each, such as "24 Forest"')
      if (list !== this.sent) await this.online.request('deck', { list, name })
      this.sent = list
      save('online-deck', { name, list, own: this.own })
      await this.online.request('ready', { ready: true })
    } catch (e) {
      const all = e.problems?.length ? e.problems.map(p => p.message) : [e.message]
      this.problems.replaceChildren(...all.slice(0, 8).map(message => h('li', {}, `${sentence({ message })}.`)),
        ...(all.length > 8 ? [h('li', {}, `And ${all.length - 8} more.`)] : []))
    } finally {
      this.ready.disabled = false
      refocus(this.ready)
    }
  }

  /** The player's own list as the server needs it: plain, with the names that the engine knows. */
  async ownList() {
    const text = this.list.value
    const advice = adviceFor(text)
    if (advice) throw new Error(advice)
    // Without the engine in this page, the server has to do with what there is.
    const found = text.trim() && !this.list.readOnly ? await this.readList(text).catch(() => null) : null
    this.told.textContent = found ? wordsFor(found) : ''
    return found?.list ?? text
  }

  async putBot() {
    const { value } = this.botDeck
    let list = this.decks[value]?.list
    try {
      list ??= await this.ownList()
    } catch (e) {
      this.problems.replaceChildren(h('li', {}, e.message))
      return
    }
    const { room, welcome } = this.online
    const seat = room.seats.findIndex(s => s.kind === 'free')
    this.act('bot', { seat, bot: welcome.bots[0], list })
    // The next one gets another deck.
    if (this.decks[value]) this.botDeck.value = (Number(value) + 1) % this.decks.length
  }

  // ---- Rules and the start ----

  showRules(now, host, taken) {
    const format = this.deckRules
    this.rules.disabled = !host
    this.format.value = JSON.stringify(now.format)
    const fill = (select, pairs, value) => {
      const known = pairs.some(([, v]) => JSON.stringify(v) === JSON.stringify(value))
      select.replaceChildren(...(known ? pairs : [...pairs, ['special', value]]).map(([label, v]) => h('option', { value: JSON.stringify(v) }, `${label}`)))
      select.value = JSON.stringify(value)
    }
    const most = Math.min(6, Number(format?.max_players) || 6)
    const counts = [2, 3, 4, 5, 6].filter(n => n <= most && n >= taken).map(n => [n, n])
    fill(this.count, counts, now.seats)
    fill(this.clock, clocks, now.clock ?? null)
    fill(this.pace, speeds, now.pace_ms)
    this.locked.checked = Boolean(now.locked)
  }

  async setOptions(change) {
    const { room } = this.online
    const options = { ...room.options, ...change }
    if (await this.act('options', { options })) save('online-options', { ...options, locked: false })
    // Shows again what is true, if it did not work.
    else this.update(this.online.room)
  }

  async act(type, fields) {
    this.problem.textContent = ''
    try {
      await this.online.request(type, fields)
      return true
    } catch (e) {
      this.problem.textContent = `${sentence(e)}.`
      return false
    }
  }
}
