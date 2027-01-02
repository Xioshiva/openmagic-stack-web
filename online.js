// A copy of clients/js/online.js from https://github.com/Xioshiva/openmagic-stack-online, see README.md. Change it there.
// A client for the game server, for browsers and for Node 22 or later. No dependencies.
// The messages are in docs/PROTOCOL.md.
//
//   const online = new Online('localhost:7777', { client: 'my table' })
//   online.on('room', room => ...)
//   online.on('update', update => ...)
//   await online.create('Ann', { format: 'commander', seats: 4 })
//   await online.request('deck', { list: '24 Forest\n36 Timber Bear' })
//
// Names, chat and card texts come from strangers. Show them as text, never as HTML.

const PROTOCOL = 1
/** Card numbers in one request. */
const BATCH = 200
/** A compressed message may become this long, in bytes. The server sends less. */
const LONGEST = 64 * 1024 * 1024
/** How long to wait for a connection, and how often to look whether it is still alive. In milliseconds. */
const PATIENCE = 15_000
const BEAT = 15_000
/** After these goodbyes, coming back by itself would be wrong. */
const FINAL = ['taken_over', 'removed', 'left']
/** These errors may be gone at the next try to come back. */
const PASSING = ['connection', 'too_fast', 'full', 'broken']
const STORED = 'online-seat'

/** `code` is one from PROTOCOL.md, or "connection" if there is none. `problems` says what is wrong with a deck. */
export class OnlineError extends Error {
  constructor(code, message, problems = []) {
    super(message)
    this.code = code
    this.problems = problems
  }
}

/**
 * The address for the WebSocket, from what somebody typed: "localhost:7777", "play.example.org",
 * or the address of a page that the server hands out. Without ws:// or http:// it is taken as
 * encrypted if `secure`, and otherwise if it has no port and is not a number or "localhost".
 */
export function playAddress(typed, secure = false) {
  const text = typed.trim()
  const scheme = /^(ws|http)(s?):\/\//i.exec(text)
  const rest = scheme ? text.slice(scheme[0].length) : text
  const host = rest.split(/[/?#]/)[0]
  if (!host || /\s/.test(rest)) throw new OnlineError('connection', 'This is not the address of a server.')
  const plain = /:\d+$|^localhost$|^[\d.]+$|^\[/i.test(host)
  const encrypted = scheme ? scheme[2] !== '' : secure || !plain
  try {
    const url = new URL('play', `http${encrypted ? 's' : ''}://${rest.split(/[?#]/)[0]}`)
    return `ws${encrypted ? 's' : ''}://${url.host}${url.pathname}`
  } catch {
    throw new OnlineError('connection', 'This is not the address of a server.')
  }
}

const isObject = v => typeof v === 'object' && v !== null && !Array.isArray(v)
const isNumber = v => Number.isSafeInteger(v) && v >= 0
const isText = v => typeof v === 'string'
const isSeat = v => isObject(v) && ['free', 'player', 'bot'].includes(v.kind) && (v.kind === 'free' || isText(v.name))
const isList = (v, is) => Array.isArray(v) && v.every(is)
const isCards = v => v === undefined || isList(v, c => Array.isArray(c) && isText(c[0]) && isNumber(c[1]))
const isDeck = v => isObject(v) && isCards(v.main) && isCards(v.sideboard)
const isNext = v => isObject(v) && isList(v.ready, r => typeof r === 'boolean') && isNumber(v.chooser) && isDeck(v.deck) && isDeck(v.original)
  && isList(v.free_cards, isText)
const isAfter = v => isObject(v) && isNumber(v.left) && [v.hand, v.next].every(c => c === undefined || isList(c, isNumber))
const isMatch = v => isObject(v) && isNumber(v.best_of) && isNumber(v.game) && isList(v.wins, isNumber) && Array.isArray(v.results)
  && (v.next === null || isNext(v.next))
const isCard = v => isObject(v) && isText(v.name) && isText(v.sheet)
const isPlace = v => v === null || isNumber(v)

/** What the messages must look like so that nothing here or in a page trips over them. */
const shapes = {
  welcome: m => isList(m.formats, f => isObject(f) && isText(f.id) && isText(f.name)) && isList(m.bots, isText),
  seated: m => isText(m.room) && isText(m.token) && isNumber(m.seat),
  room: m => isText(m.room) && ['lobby', 'drafting', 'playing', 'over'].includes(m.phase) && isObject(m.options) && isNumber(m.game)
    && isList(m.seats, isSeat) && (m.you === null || isNumber(m.you) && m.you < m.seats.length) && isNumber(m.host),
  update: m => isNumber(m.game) && isNumber(m.revision) && isNumber(m.seat) && isList(m.names, isText) && isNumber(m.seen)
    && isList(m.events, isObject) && m.events.length <= m.seen && isObject(m.view) && isList(m.view.players, isObject)
    && (m.decision === null || isObject(m.decision) && isList(m.decision.options, o => isObject(o) && isText(o.text)))
    && (!m.match || isMatch(m.match))
    && (m.after === undefined || isList(m.after, isAfter))
    && (!m.clock || isObject(m.clock) && isList(m.clock.reserve_ms, isNumber) && isNumber(m.clock.free_ms)),
  draft: m => isNumber(m.seat) && isNumber(m.revision) && ['picking', 'building', 'done'].includes(m.stage) && isNumber(m.round) && isNumber(m.rounds)
    && isPlace(m.pick) && isPlace(m.passes_to) && isList(m.seats, s => isObject(s) && isText(s.name) && isNumber(s.cards) && isNumber(s.packs))
    && m.seat < m.seats.length && (m.pack === null || isList(m.pack, isCard)) && isList(m.pool, isCard) && (m.deck === null || isDeck(m.deck))
    && isList(m.free_cards, isText),
  draft_advice: m => isNumber(m.id) && isPlace(m.card) && (m.deck === null || isDeck(m.deck)),
  done: m => isNumber(m.id) && (m.notes === undefined || isList(m.notes, isText)),
  error: m => isText(m.code) && isText(m.message),
  said: m => isNumber(m.seat) && isText(m.name) && isText(m.text),
  emoted: m => isNumber(m.seat) && isText(m.emote),
  voice: m => isNumber(m.seat) && Number.isFinite(m.level),
  signal: m => isNumber(m.from),
  cards: m => isObject(m.cards),
  record: m => isObject(m.record),
  voice_key: m => isText(m.key),
  payment: m => isNumber(m.id) && (m.payment === null || isObject(m.payment) && isList(m.payment.objects, isNumber)),
  fight_foreseen: m => isNumber(m.id) && [m.gone, m.may_go, m.at_risk].every(ids => isList(ids, isNumber)) && isList(m.players, isObject),
  bye: m => isText(m.code) && isText(m.message),
}

/** The text of a message. Long ones come compressed. */
async function textOf(data) {
  if (isText(data)) return data
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  const decoder = new TextDecoder()
  let text = ''
  for (let size = 0; ;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    size += value.length
    if (size > LONGEST) throw new Error('a message is too long')
    text += decoder.decode(value, { stream: true })
  }
}

/** The seat that `storage` remembers: {address, room, token}, or null. */
export function rememberedSeat(storage) {
  try {
    const seat = JSON.parse(storage.getItem(STORED))
    return ['address', 'room', 'token'].every(k => isText(seat?.[k]) && seat[k]) ? seat : null
  } catch {
    return null
  }
}

export class Online {
  /**
   * address: where the server is, see playAddress.
   * options.client: the name of your program, for the server's log.
   * options.key: the server's key, if it needs one for making rooms.
   * options.secure: whether an address without ws:// or wss:// means an encrypted one.
   * options.storage: something like sessionStorage, to remember the seat in. Then
   * `new Online(seat.address, ...).resume(seat)` with `rememberedSeat(storage)` gets it back.
   * options.waits: the pauses before each try to come back after a lost connection, in milliseconds.
   */
  constructor(address, { client = 'online.js', key, secure, storage, waits } = {}) {
    this.url = playAddress(address, secure)
    this.client = client
    this.key = key
    this.storage = storage
    // Half a second, then twice as long each time up to 15 seconds, for about ten minutes.
    this.waits = waits ?? Array.from({ length: 45 }, (_, i) => Math.min(15_000, 500 * 2 ** i))
    /** {state, why, until}. state: "off", "connecting", "open", "waiting" until the next try, or "closed". */
    this.status = { state: 'off' }
    /** The newest messages of these kinds. */
    this.welcome = null
    this.room = null
    this.update = null
    this.draft = null
    /** The chat since we have the seat, with the last lines before that. */
    this.chat = []
    /** What gets our seat back: {address, room, token}. The token is a secret. The number is in `room.you`. */
    this.seat = null
    /** Definitions of cards by number, as far as we have them. null for numbers that do not exist. */
    this.definitions = new Map()
    this.handlers = new Map()
    this.pending = new Map()
    this.nextId = 1
    this.tries = 0
    this.final = false
  }

  /**
   * Calls `handler` at each event of this kind, and returns a function that ends that.
   *
   * status: this.status changed.
   * seated: we have a seat. The latest chat of the room follows as `said`, again each time that we come back.
   * room, said, emoted, voice, signal: as the server sent them. `emoted` and `voice` can also be about our own seat.
   * update: as the server sent it, but `events` holds only what we did not have yet. `missed` says how
   * many events the server left out before them, and `undone` how many we had that never
   * happened, because the server lost them in a crash. In a match of several games, `match.game` tells
   * which one it is about, and there are only events of that one.
   * draft: as the server sent it. `this.draft` is null again once everybody's cards are forgotten.
   * problem: an error that belongs to no request, {code, message}.
   * bye: the server ended the connection, {code, message}.
   */
  on(kind, handler) {
    if (!this.handlers.has(kind)) this.handlers.set(kind, new Set())
    this.handlers.get(kind).add(handler)
    return () => this.handlers.get(kind).delete(handler)
  }

  emit(kind, message) {
    for (const handler of [...this.handlers.get(kind) ?? []]) {
      try {
        handler(message)
      } catch (e) {
        // A mistake in a page must not stop the messages.
        console.error(e)
      }
    }
  }

  // ---- Getting a seat ----

  /** Makes a room and sits down in it. */
  create(name, options = {}) {
    return this.enter('create', { name, options })
  }

  join(room, name) {
    return this.enter('join', { room, name })
  }

  /** Takes a seat again that rememberedSeat found. */
  async resume(seat) {
    this.seat = seat
    await this.comeBack()
  }

  async enter(type, fields) {
    if (!this.connected) await this.open()
    await this.request(type, fields)
  }

  /** Gives up the seat for good, which concedes a running game. */
  async leave() {
    try {
      if (this.connected) await this.request('leave')
    } catch {
      // The connection may end before the answer comes.
    }
    this.forget()
    this.close()
  }

  /** Ends the connection. The seat stays ours. */
  close() {
    this.final = true
    clearTimeout(this.timer)
    if (this.socket) this.drop('You closed the connection.')
    else this.setStatus('closed')
  }

  get connected() {
    return this.status.state === 'open'
  }

  // ---- Requests ----

  /**
   * Sends a request and waits for the answer. Rejects with an OnlineError. After `deck` and `bot`,
   * the answer can have `notes`: what the server guessed in the list, or left out.
   */
  request(type, fields = {}) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++
      if (!this.send({ ...fields, type, id })) return reject(new OnlineError('connection', 'There is no connection to the server.'))
      this.pending.set(id, { type, resolve, reject })
    })
  }

  /** Sends something without waiting for an answer. Returns whether there is a connection. */
  send(message) {
    if (this.socket?.readyState !== 1) return false
    this.socket.send(JSON.stringify(message))
    return true
  }

  /** How loud this player speaks, from 0 to 1. Gets lost without a connection, which does not matter. */
  voice(level) {
    this.send({ type: 'voice', level })
  }

  /** Whether the server understands something that older ones do not, see `can` in PROTOCOL.md. */
  can(what) {
    return Array.isArray(this.welcome?.can) && this.welcome.can.includes(what)
  }

  /** Shows a feeling to everybody, such as "nice". Rejects with `too_fast` if there were too many. */
  emote(emote) {
    return this.request('emote', { emote })
  }

  /** After a game: turns up the card that we would have drawn next, or this bot. It is in `after` of the next update. */
  nextCard(seat) {
    return this.request('next_card', { seat })
  }

  /** After a game: shows our hand to everybody, or that of this bot. */
  showHand(seat) {
    return this.request('show_hand', { seat })
  }

  /** For a program without a seat that tells who speaks. It then sends {type: 'voice', seat, level}. `key` is from `voiceKey`. */
  attach(room, key) {
    return this.enter('attach', { room, key })
  }

  /**
   * Between two games of a match: I play the next one with these lists, {main, sideboard} as in `match.next.deck`,
   * or without them with the same deck as before.
   */
  sideboard(lists) {
    return this.request('sideboard', lists && { main: lists.main ?? [], sideboard: lists.sideboard ?? [] })
  }

  /** In a draft: takes the card at this place of `draft.pack`. */
  pick(card) {
    return this.request('pick', { revision: this.draft?.revision ?? 0, card })
  }

  /** After all cards are taken: I play with this main deck, [[name, number], ...]. The rest is the sideboard. */
  draftDeck(main) {
    return this.request('draft_deck', { main })
  }

  /** What a bot would do in our place: `card` is a place in `draft.pack`, or `deck` has a `main`. Both can be null. */
  draftAdvice() {
    return this.request('draft_advice')
  }

  /** The host wants another draft, perhaps with other players. */
  draftAgain() {
    return this.request('draft_again')
  }

  /** The record of the last game or match, for replays. */
  async record() {
    return (await this.request('record'))?.record
  }

  /** A key for a program that tells who speaks. Only the host gets one, and a new one ends the one before. */
  async voiceKey() {
    return (await this.request('voice_key'))?.key
  }

  /** Gets the definitions of these card numbers into `definitions`, as far as they are not there. */
  async cards(numbers) {
    const missing = [...new Set(numbers)].filter(n => isNumber(n) && !this.definitions.has(n))
    for (let i = 0; i < missing.length; i += BATCH) {
      const batch = missing.slice(i, i + BATCH)
      const answer = await this.request('cards', { cards: batch })
      for (const n of batch) {
        const card = answer?.cards[n]
        this.definitions.set(n, isObject(card) ? card : null)
      }
    }
  }

  // ---- The connection ----

  setStatus(state, more) {
    this.status = { state, ...more }
    this.emit('status', this.status)
  }

  /** Connects and says hello. */
  open() {
    this.final = false
    this.goodbye = null
    this.setStatus('connecting')
    return new Promise((resolve, reject) => {
      const late = setTimeout(() => this.drop('The server does not answer.'), PATIENCE)
      this.failed = error => { clearTimeout(late); reject(error) }
      let socket
      try {
        socket = new WebSocket(this.url)
      } catch {
        // drop() needs something to close.
        this.socket = { close() {} }
        return this.drop('The browser does not allow this connection. A page that came over https can only reach servers with a certificate.')
      }
      socket.binaryType = 'arraybuffer'
      this.socket = socket
      this.pinged = false
      // Messages wait for those before them, because unpacking takes time.
      let queue = Promise.resolve()
      const inOrder = work => { queue = queue.then(work).catch(e => console.warn('A message was not understood:', e)) }
      socket.onopen = () => {
        const hello = { protocol: PROTOCOL, client: this.client, gzip: true, ...(this.key && { key: this.key }) }
        this.request('hello', hello).then(() => {
          clearTimeout(late)
          this.openSince = Date.now()
          this.beat = setInterval(() => this.look(), BEAT)
          this.beat.unref?.()
          this.setStatus('open')
          resolve()
        }, error => {
          this.failed(error)
          this.goodbye = error
          this.drop(error.message)
        })
      }
      socket.onmessage = ({ data }) => inOrder(async () => {
        const text = await textOf(data)
        if (socket === this.socket) this.read(JSON.parse(text))
      })
      socket.onclose = ({ reason }) => inOrder(() => {
        if (socket !== this.socket) return
        // The code of a goodbye is there as well, if that message did not come through.
        if (FINAL.includes(reason) && !this.goodbye) this.read({ type: 'bye', code: reason, message: 'the server ended the connection' })
        this.drop(this.openSince ? 'The connection is lost.' : 'The server cannot be reached.')
      })
    })
  }

  /** A connection can die without a word, for example when a computer sleeps. */
  look() {
    if (this.pinged) return this.drop('The server does not answer any more.')
    this.pinged = true
    this.send({ type: 'ping', id: this.nextId++ })
  }

  /** The connection is over. Comes back later, unless there is a reason not to. */
  drop(message) {
    const { socket } = this
    if (!socket) return
    this.socket = null
    socket.onopen = socket.onmessage = socket.onclose = null
    socket.close()
    clearInterval(this.beat)
    const error = new OnlineError('connection', message)
    this.failed(error)
    for (const { reject } of this.pending.values()) reject(error)
    this.pending.clear()
    // Whoever is thrown out again and again waits longer each time.
    if (this.openSince && Date.now() - this.openSince > BEAT) this.tries = 0
    this.openSince = null
    const seated = this.seated
    this.seated = false
    // Then comeBack says what is next.
    if (this.returning) return
    const why = this.goodbye ?? error
    if (seated && !this.final) this.tryLater(why)
    else this.setStatus('closed', { why })
  }

  tryLater(why) {
    const wait = this.waits[this.tries++]
    if (wait === undefined) {
      this.tries = 0
      return this.setStatus('closed', { why })
    }
    // Not everybody at the same moment, after a server was away.
    const pause = wait * (0.6 + Math.random() * 0.4)
    this.timer = setTimeout(() => this.comeBack().catch(() => {}), pause)
    this.setStatus('waiting', { why, until: Date.now() + pause })
  }

  /** Takes our seat again right now, also after giving up or after `taken_over`. */
  async comeBack() {
    if (this.returning || this.connected || !this.seat) return
    clearTimeout(this.timer)
    this.returning = true
    try {
      await this.open()
      const { room, token } = this.seat
      // If another game is on meanwhile, the server sends that one from its first event.
      const { seen = 0, game } = this.update ?? {}
      await this.request('resume', { room, token, seen, ...(game !== undefined && { game }) })
      this.returning = false
    } catch (error) {
      this.drop(error.message)
      this.returning = false
      if (!this.final && PASSING.includes(error.code)) this.tryLater(error)
      else {
        if (['token', 'no_room'].includes(error.code)) this.forget()
        this.setStatus('closed', { why: error })
      }
      throw error
    }
  }

  forget() {
    this.seat = null
    try {
      this.storage?.removeItem(STORED)
    } catch {
      // Then nothing was stored either.
    }
  }

  // ---- Messages ----

  read(message) {
    this.pinged = false
    // Later versions of the protocol add kinds that we do not know.
    if (!isObject(message) || !Object.hasOwn(shapes, message.type)) return
    if (!shapes[message.type](message)) return console.warn(`A message of the kind ${message.type} looks wrong.`)
    const { type, ...m } = message
    switch (type) {
      case 'welcome': return this.greeted(m)
      case 'seated': return this.sitDown(m)
      case 'update': return this.goOn(m)
      case 'room':
        // Only programs without a seat belong nowhere.
        if (m.you === null && this.seated) return
        this.room = m
        if (m.phase !== 'drafting' && !m.drafted) this.draft = null
        return this.emit('room', m)
      case 'done': return this.settle(m.id, r => r.resolve(r.answer ?? (m.notes && { notes: m.notes })))
      case 'error': {
        const problems = isList(m.problems, p => isText(p?.message)) ? m.problems : []
        const error = new OnlineError(m.code, m.message, problems)
        return m.id === undefined ? this.emit('problem', error) : this.settle(m.id, r => r.reject(error))
      }
      // What was asked for comes before its "done", and the server answers in order.
      case 'cards': case 'record': case 'voice_key': {
        const request = [...this.pending.values()].find(r => r.type === type && !r.answer)
        if (request) request.answer = m
        return
      }
      case 'payment': case 'fight_foreseen': case 'draft_advice': {
        const request = this.pending.get(m.id)
        if (request) request.answer = m
        return
      }
      case 'draft':
        this.draft = m
        return this.emit('draft', m)
      case 'said':
        this.chat = [...this.chat.slice(-199), m]
        return this.emit('said', m)
      case 'voice': return this.emit('voice', { seat: m.seat, level: Math.min(1, Math.max(0, m.level)) })
      case 'bye':
        this.goodbye = new OnlineError(m.code, m.message)
        if (FINAL.includes(m.code)) this.final = true
        if (['removed', 'left'].includes(m.code)) this.forget()
        return this.emit('bye', m)
      default: return this.emit(type, m)
    }
  }

  settle(id, how) {
    const request = this.pending.get(id)
    this.pending.delete(id)
    if (request) how(request)
  }

  greeted(welcome) {
    // Another version of the server may number the cards in another way.
    const { server, cards } = this.welcome ?? {}
    if (server !== welcome.server || cards !== welcome.cards) this.definitions.clear()
    this.welcome = welcome
  }

  sitDown({ room, token }) {
    this.seat = { address: this.url, room, token }
    this.seated = true
    this.chat = []
    // Only for making rooms.
    this.key = undefined
    try {
      this.storage?.setItem(STORED, JSON.stringify(this.seat))
    } catch {
      // Some previews have no storage. Then the seat is lost with the page.
    }
    this.emit('seated', this.seat)
  }

  goOn(update) {
    const before = update.seen - update.events.length
    let had = this.update?.game === update.game ? this.update.seen : 0
    // The events of the earlier games of a match count, but they do not come again.
    if (update.match && had < before && (!had || this.update.match?.game !== update.match.game)) had = before
    const events = update.events.slice(Math.max(0, had - before))
    this.update = { ...update, events, missed: Math.max(0, before - had), undone: Math.max(0, had - update.seen) }
    this.emit('update', this.update)
  }
}
