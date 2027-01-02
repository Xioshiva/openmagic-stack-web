// The screens around a game with others: finding a room, and the lobby where everybody gets ready.
// Names come from strangers. h() never reads text as HTML.
import { credits } from './credits.js'
import { DeckField, deckOptions, OWN } from './deck-field.js'
import { Online, playAddress } from './online.js'
import { sentence } from './online-table.js'
import { dropSeat, keptSeats } from './seats.js'
import { save, saved, tabStorage } from './storage.js'
import { ask, h } from './view.js'

const limit = (free_s, reserve_s) => [`${free_s} s each time, ${reserve_s % 60 ? `${reserve_s} s` : `${reserve_s / 60} min`} in reserve`, { free_s, reserve_s }]
const clocks = [['no time limit', null], limit(90, 300), limit(45, 120), limit(20, 60)]
const lengths = [['one game', 1], ['best of three', 3]]
const speeds = [['slow', 900], ['normal', 400], ['instant', 0]]

/** Whether others can open the address of this page, too. */
const shared = /^https?:$/.test(location.protocol)
/** Such a page may be from the game server itself. GitHub Pages has no game server. */
const servedBy = shared && !/\.github\.io$/.test(location.hostname) ? location.host : ''
/** From such a page, browsers reach only servers with a certificate, apart from some exceptions. */
const secure = location.protocol === 'https:'

/** The whole address of a server, as a seat has it, or null. */
function addressOf(typed) {
  try {
    return playAddress(typed, secure)
  } catch {
    return null
  }
}

export const connect = (address, key) =>
  new Online(address, { client: 'browser page', key, secure, storage: tabStorage })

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

/** The code in what somebody typed or pasted, which can be a whole link. */
const codeIn = text => new URLSearchParams(text.split('#')[1] ?? '').get('room') ?? text

const listed = names => new Intl.ListFormat('en').format(names)

/** A way back to each of these seats, see `keptSeats`. onBack(seat) goes there. `forget`: whether the player can also give one up. */
export const waysBack = (seats, onBack, forget = true) => seats.map(seat => {
  const { playing, drafting, others, name, room } = seat
  const what = drafting ? 'draft' : 'game'
  const people = others.length ? ` with ${listed(others)}` : ''
  const box = h('section.kept.seat', { 'aria-label': `Room ${room}` },
    h('p', {}, h('strong', {}, playing ? `Your ${what}${people} is not over.` : `You have a seat in the room${people}.`), ` You are ${name} in room ${room}.`),
    h('div.buttons', {},
      h('button.main', { type: 'button', onclick: () => onBack(seat) }, playing ? `Back to the ${what}` : 'Back to the room'),
      forget && h('button.quiet', { type: 'button', onclick: () => { dropSeat(seat); box.remove() } }, 'Forget it')))
  return box
})

/** The room that the address of this page invites to, or null: {room, server}. */
export function invitation() {
  const link = new URLSearchParams(location.hash.slice(1))
  const room = link.get('room')?.trim()
  return room ? { room, server: link.get('server') ?? servedBy } : null
}

/**
 * The screen to find a room, or to come into the one of an invitation.
 * modes: the buttons to change between playing alone and with others.
 * problem: why the player is here again, or ''.
 * onSeat(online): called with a connection that has a seat.
 * onBack(seat): goes back to a seat that the player had before.
 * onOther(): the player wants something else than the invitation.
 */
export function joinScreen({ modes, problem = '', onSeat, onBack, onOther }) {
  const invited = invitation()
  /** A link without a server on a page that is not from one: the player has to know where it is. */
  const known = Boolean(invited?.server)
  const seats = keptSeats().filter(s => !known || s.room === invited.room.toUpperCase() && s.address === addressOf(invited.server))
  const input = (name, props) => h('input', { name, autocomplete: 'off', spellcheck: false, ...props })
  const address = input('address', {
    size: 26, placeholder: secure ? 'such as play.example.org' : 'such as 192.168.1.5:7777',
    value: invited?.server || (saved('online-address') ?? servedBy),
  })
  const usual = saved('online-name') ?? ''
  // Somebody else may want to play on the same computer.
  const name = input('name', { size: 16, maxLength: 24, value: known && seats.some(s => s.name === usual) ? '' : usual })
  const code = input('code', { size: 10, placeholder: 'KXP7QD', value: invited?.room ?? '', 'aria-label': 'Code of the room' })
  const key = input('key', { size: 16, type: 'password' })
  const keyField = h('label', { hidden: true }, "The server's key ", key)
  const note = h('p.problem', { role: 'alert' }, problem)

  const enter = async (button, how) => {
    const called = name.value.trim()
    note.textContent = called ? '' : 'Write your name first, so that the others know who you are.'
    if (!called) return name.focus()
    const label = button.textContent
    for (const b of [join, make]) b.disabled = true
    button.textContent = 'Connecting…'
    let online
    try {
      online = connect(address.value, key.value)
      save('online-address', address.value.trim())
      save('online-name', called)
      await how(online, called)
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
  const back = waysBack(seats, onBack, !known)
  // Whoever comes with a link has only to say who they are.
  if (invited) setTimeout(() => (back[0]?.querySelector('button') ?? (name.value ? join : name)).focus())
  if (known) {
    const playing = seats.some(s => s.playing)
    return h('div.start.invited', { onkeydown: e => { if (e.key === 'Enter' && e.target === name) join.click() } },
      h('h1', {}, 'OpenMagic Stack'), h('h2', {}, 'You are invited to a game'), back,
      // Nobody else gets into a running game.
      playing ? null : h('div.fields', {}, h('label', {}, back.length ? 'Or come in as somebody else ' : 'Your name ', name), join),
      note, h('button.quiet', { type: 'button', onclick: onOther }, 'Play something else'),
      h('p.small', {}, `This is room ${invited.room.toUpperCase()} on the game server ${invited.server}. The server knows your name, your deck and what you write there.`),
      credits())
  }
  const screen = h('div.start', {
    onkeydown: e => { if (e.key === 'Enter' && e.target.matches('input')) (code.value && e.target !== key ? join : make).click() },
  },
    h('h1', {}, 'OpenMagic Stack'), modes, back,
    h('p', {}, 'Play with two to six people, with bots in free seats. One of you makes a room and gives its code to the others.'),
    h('div.fields', {}, h('label', {}, 'Server ', address), h('label', {}, 'Your name ', name)),
    h('div.ways', {},
      h('section', {}, h('h2', {}, 'Somebody gave you a code'), h('div.fields', {}, code, join)),
      h('section', {}, h('h2', {}, 'You start'), h('div.fields', {}, make, keyField))),
    note,
    h('p.small', {}, 'This needs a game server, which one of you runs: ',
      h('a', { href: 'https://github.com/Xioshiva/openmagic-stack-online', target: '_blank', rel: 'noreferrer' }, 'openmagic-stack-online'),
      '. The server knows your name, your deck and what you write here.',
      secure && !servedBy && ' Many browsers don\'t let this page reach a server in your own network. Open the address that the server shows instead.'),
    credits())
  return screen
}

/** At such an address, others would only find their own computer. */
const onlyHere = /^(localhost|127\.[\d.]+|\[::1\])$/.test(location.hostname)

/** A link that opens this page with the code filled in, if it is not a file. */
function linkTo({ url, seat }) {
  if (!shared) return null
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
  /**
   * parts: elements that the lobby shows, and that live longer: {chat, voice}. cards: see RoomCards in main.js.
   * onDeck(list): called when the player has given their deck to the server, or one to a bot.
   * onDraft(): the player wants to change the deck that they have from a draft.
   */
  constructor(online, { chat, voice, cards, onLeave, onDeck, onDraft }) {
    this.online = online
    this.cards = cards
    this.onDeck = onDeck
    const { welcome } = online
    /** The list that the server has. */
    this.sent = null
    const select = (name, props) => h('select', { name, ...props })

    const code = online.seat.room
    const link = linkTo(online)
    this.seats = h('ul.seats')
    this.botDeck = select('bot-deck', { 'aria-label': "The bot's deck" })
    this.addBot = h('button', { type: 'button', onclick: () => this.putBot() }, 'Add a bot')
    this.bots = h('div.fields', {}, this.addBot, h('label', {}, 'with ', this.botDeck))
    /** What can be drafted here, {code, name}. An older server knows no drafts. */
    this.sets = online.can('draft') ? welcome.sets ?? [] : []

    this.deck = new DeckField({
      label: 'Your deck', name: 'deck', rows: 9, own: saved('online-deck')?.own ?? '',
      read: text => cards.read(text, online.room.options.format), onChange: () => this.changeDeck(),
      find: deck => cards.search(online.room.options.format, deck),
    })
    this.ownDeck = h('div.own-deck', {}, this.deck.list, this.deck.finder, this.deck.led, this.deck.told)
    /** What stands there instead if the decks come from a draft. */
    this.plan = h('p')
    this.change = h('button.quiet', { type: 'button', onclick: onDraft }, 'Change my deck')
    this.again = h('button.quiet', { type: 'button', onclick: () => this.draftAgain() }, 'Draft again')
    this.problems = h('ul.problem', { role: 'alert' })
    this.ready = h('button', { type: 'button', onclick: () => this.getReady() })

    const change = key => e => this.setOptions({ [key]: JSON.parse(e.target.value) })
    this.format = select('format', { onchange: change('format') })
    this.format.append(...welcome.formats.map(f => h('option', { value: JSON.stringify(f.id) }, f.name)))
    this.draft = select('draft', { onchange: e => this.chooseDraft(JSON.parse(e.target.value)) })
    this.table = select('draft-seats', {
      onchange: e => this.setOptions({ draft: { ...online.room.options.draft, seats: JSON.parse(e.target.value) } }),
      title: 'Bots take the seats of the draft that none of you has. They only draft, you play with each other',
    })
    this.count = select('seats', { onchange: change('seats') })
    this.length = select('best_of', {
      onchange: change('best_of'),
      title: 'In a best of three, whoever wins two games wins the match. Between them, you can exchange cards with your sideboard',
    })
    this.clock = select('clock', {
      onchange: change('clock'),
      title: 'For each decision. Whoever needs longer uses up their reserve, which is for the whole game. After that, the game goes on without their answer',
    })
    this.pace = select('pace', { onchange: change('pace_ms') })
    this.locked = h('input', { type: 'checkbox', name: 'locked', onchange: e => this.setOptions({ locked: e.target.checked }) })
    this.rules = h('fieldset', {}, h('legend', {}, 'Rules of this room'), h('div.fields', {},
      this.sets.length ? h('label', {}, 'Decks ', this.draft) : null, h('label', {}, 'Around the table ', this.table),
      h('label', {}, 'Format ', this.format), h('label', {}, 'Seats ', this.count),
      h('label', {}, 'Match ', this.length), h('label', {}, 'Time limit ', this.clock),
      h('label', {}, 'Bots play ', this.pace), h('label', {}, this.locked, ' Nobody else can come in')))

    this.start = h('button', { type: 'button', onclick: () => this.begin() }, 'Start the game')
    this.waits = h('p', { role: 'status' })
    this.problem = h('p.problem', { role: 'alert' })

    this.element = h('div.lobby', {},
      h('header', {},
        h('div', {}, h('h1', {}, 'Room ', h('output.code', { title: 'The code of this room' }, code)), h('p.small', {}, 'Whoever has this code can join.',
          link && onlyHere && ` The link only works on this computer. For others, write its address in your network instead of ${location.hostname}.`)),
        h('div.buttons', {}, copyButton('Copy the code', () => code), link ? copyButton('Copy a link', () => link) : null,
          h('button.quiet', { type: 'button', onclick: onLeave }, 'Leave the room'))),
      h('div.main-part', {},
        h('section', {}, this.seats, this.bots),
        h('fieldset', {}, h('legend', {}, 'Your deck'), this.plan, h('div.fields', {}, this.deck.select, this.ready, this.change, this.again), this.problems, this.ownDeck),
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
    const first = room.seats[room.host]
    const others = room.seats.filter(s => s.kind === 'player' && !s.ready && s !== first).map(s => (s === me ? 'you' : s.name))
    const taken = room.seats.filter(s => s.kind !== 'free').length

    const { key } = document.activeElement?.dataset ?? {}
    this.seats.replaceChildren(...room.seats.map((s, i) => this.seat(s, i, room)))
    if (key) this.seats.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus()

    const { drafted, options: { draft, format } } = room
    // Nobody can join between a draft and the games after it.
    this.bots.hidden = !host || Boolean(drafted)
    this.addBot.disabled = taken === room.seats.length
    this.botDeck.parentNode.hidden = this.deck.select.hidden = this.ownDeck.hidden = Boolean(draft)
    this.plan.hidden = !draft
    this.change.hidden = !drafted
    this.again.hidden = !drafted || !host
    if (draft) this.plan.textContent = this.planFor(draft, drafted)
    else this.fillDecks(format)
    // Whoever starts the game is ready then.
    this.element.classList.toggle('guest', !host)
    this.ready.hidden = host
    this.ready.textContent = me.ready ? 'Not ready after all' : 'I am ready'
    this.ready.classList.toggle('main', !me.ready)
    this.showRules(room.options, host, taken)
    this.start.hidden = !host
    this.start.disabled = this.beginning || taken < 2 || others.length > 0
    this.start.classList.toggle('main', !this.start.disabled)
    const next = draft && !drafted ? 'draft' : 'game'
    this.start.textContent = `Start the ${next}`
    this.waits.textContent = taken < 2 ? `A ${next} needs two players. Wait for somebody${host ? ', or add a bot' : ''}.`
      : others.length ? `Not ready yet: ${others.join(', ')}.`
      : host ? 'Everybody is ready.'
      : first?.connected === false ? `${first.name} starts the ${next}, but is not connected at the moment.` : `Waiting for ${first?.name} to start the ${next}.`
  }

  /** What becomes of the decks in a room that drafts. */
  planFor({ set }, drafted) {
    const name = this.sets.find(s => s.code === set)?.name ?? set
    return drafted ? `You play with what you took in the draft of ${name}.`
      : `You draft it: everybody opens three packs of ${name}, one after the other, takes a card and passes the rest on. Then you build a deck of 40 cards from what you took, and play with it.`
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
      h('span.deck.small', {}, deck ?? (s.kind === 'player' && i !== room.host && !room.options.draft ? 'no deck yet' : '')),
      s.kind === 'player' && i !== room.host ? h(`span.state${s.ready ? '.yes' : ''}`, {}, s.ready ? 'ready' : 'not ready') : null,
      host && i !== room.you && s.kind !== 'free' ? h('button.quiet', { type: 'button', 'data-key': `remove ${i}`, 'aria-label': `Remove ${s.name}`, onclick: remove }, 'Remove') : null)
  }

  // ---- Decks ----

  async fillDecks(format) {
    if (this.filledFor === format) return
    this.filledFor = format
    this.offer([])
    this.deck.told.textContent ||= 'Loading the ready-made decks…'
    const decks = await this.cards.decks(format).catch(() => null)
    if (this.filledFor !== format) return
    this.offer(decks ?? [])
    // The server knows its formats and reads lists itself.
    if (!decks) this.deck.told.textContent = 'The ready-made decks did not load. You can still paste your own list.'
  }

  offer(decks) {
    const last = saved('online-deck')?.name
    this.deck.offer(decks, decks.some(d => d.name === last) || !this.deck.own ? last : OWN, 0)
    this.botDeck.replaceChildren(...deckOptions(decks, 'the list below'))
    // Not the same deck for everybody.
    this.botDeck.selectedIndex = Math.min(1, decks.length)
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
    await this.handIn()
    this.ready.disabled = false
    refocus(this.ready)
  }

  /** Gives the server the deck and says that the player is ready. Returns whether that worked. */
  async handIn() {
    this.problems.replaceChildren()
    try {
      if (!this.online.room.options.draft) await this.giveDeck()
      await this.online.request('ready', { ready: true })
      return true
    } catch (e) {
      const all = e.problems?.length ? e.problems.map(p => p.message) : [e.message]
      this.problems.replaceChildren(...all.slice(0, 8).map(message => h('li', {}, `${sentence({ message })}.`)),
        ...(all.length > 8 ? [h('li', {}, `And ${all.length - 8} more.`)] : []))
      this.problems.scrollIntoView({ block: 'nearest' })
      return false
    }
  }

  async giveDeck() {
    const { name, list } = await this.deck.take()
    if (!list.trim()) throw new Error('write down your cards first, one line for each, such as "24 Forest"')
    if (list !== this.sent) await this.online.request('deck', { list, name })
    this.sent = list
    save('online-deck', { name, list, own: this.deck.own })
    this.onDeck(list)
  }

  /** The host does both at once. */
  async begin() {
    this.beginning = true
    this.start.disabled = true
    if (await this.handIn()) await this.act('start')
    this.beginning = false
    this.update(this.online.room)
    refocus(this.start)
  }

  async putBot() {
    const { room, welcome } = this.online
    const seat = room.seats.findIndex(s => s.kind === 'free')
    // It drafts a deck of its own.
    if (room.options.draft) return this.act('bot', { seat, bot: welcome.bots[0], list: '' })
    const { value } = this.botDeck
    const { decks } = this.deck
    let deck = decks[value]
    try {
      deck ??= await this.deck.take()
    } catch (e) {
      this.problems.replaceChildren(h('li', {}, e.message))
      return
    }
    this.act('bot', { seat, bot: welcome.bots[0], list: deck.list })
    this.onDeck(deck.list)
    // The next one gets another deck.
    if (decks[value]) this.botDeck.value = (Number(value) + 1) % decks.length
  }

  // ---- Rules and the start ----

  showRules(now, host, taken) {
    const format = this.deckRules
    this.rules.disabled = !host
    this.format.value = JSON.stringify(now.format)
    // Drafts have a format of their own.
    this.format.parentNode.hidden = Boolean(now.draft)
    this.table.parentNode.hidden = !now.draft
    const fill = (select, pairs, value) => {
      const known = pairs.some(([, v]) => JSON.stringify(v) === JSON.stringify(value))
      select.replaceChildren(...(known ? pairs : [...pairs, ['special', value]]).map(([label, v]) => h('option', { value: JSON.stringify(v) }, `${label}`)))
      select.value = JSON.stringify(value)
    }
    const most = Math.min(6, Number(format?.max_players) || 6)
    const counts = [2, 3, 4, 5, 6].filter(n => n <= most && n >= taken).map(n => [n, n])
    fill(this.count, counts, now.seats)
    fill(this.draft, [['everybody brings one', null], ...this.sets.map(s => [`draft ${s.name}`, s.code])], now.draft?.set ?? null)
    if (now.draft) fill(this.table, [2, 3, 4, 5, 6, 7, 8].filter(n => n >= taken).map(n => [n, n]), Math.max(now.draft.seats, taken))
    // Otherwise all cards would be gone. "Draft again" asks first.
    const drafted = Boolean(this.online.room.drafted)
    this.draft.disabled = this.table.disabled = drafted
    // Until then, nobody else can come in anyway.
    this.count.parentNode.hidden = this.locked.parentNode.hidden = drafted
    // A match is for two players, and formats with commanders have no sideboards. An older server knows no matches.
    this.length.parentNode.hidden = !now.best_of || Boolean(format?.commander) || taken > 2
    fill(this.length, lengths, now.best_of ?? 1)
    // Somebody can have chosen other times before.
    const others = now.clock && !clocks.some(([, c]) => c?.free_s === now.clock.free_s && c.reserve_s === now.clock.reserve_s)
    fill(this.clock, others ? [...clocks, limit(now.clock.free_s, now.clock.reserve_s)] : clocks, now.clock ?? null)
    fill(this.pace, speeds, now.pace_ms)
    this.locked.checked = Boolean(now.locked)
  }

  async setOptions(change) {
    const { room } = this.online
    // Only what changes: a best of three has two seats, and more seats end it, so the server has to know what was meant.
    if (await this.act('options', { options: change })) {
      const { best_of: _, draft, ...options } = { ...room.options, ...change, locked: false }
      // Another server may not know drafts.
      if (!draft) save('online-options', options)
    }
    // Shows again what is true, if it did not work.
    else this.update(this.online.room)
  }

  /** set: the code of what shall be drafted, or null if everybody brings a deck. */
  chooseDraft(set) {
    const { formats } = this.online.welcome
    const before = saved('online-options')?.format
    this.setOptions(set ? { draft: { set } } : { draft: null, format: formats.some(f => f.id === before) ? before : formats[0].id })
  }

  async draftAgain() {
    if (await ask('Draft again?', 'Everybody\'s cards and decks from the last draft are gone then. Others can join before the next one.', [['Draft again', true]])) this.act('draft_again')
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
