// A game on a server (online.js), with the same outside as Table in game.js, so that the view
// draws both. The server runs the bots and passes for the player, as `settings` say.
// Nothing here knows about the page.
import { AnyTable, progress } from './game.js'

/** A short wait is not worth a word on the page, in milliseconds. */
const SHORT = 400
/** How long to wait for what a card says before the game is drawn without it. */
const PATIENCE = 2000
const wait = ms => new Promise(done => setTimeout(done, ms))

/** What an error says, as the beginning of a sentence. */
export const sentence = e => `${e.message[0]?.toUpperCase() ?? ''}${e.message.slice(1).replace(/\.$/, '')}`

/** The numbers of all cards in an update. */
export function cardsIn({ view, after = [] }) {
  const found = new Set(after.flatMap(({ hand = [], next = [] }) => [...hand, ...next]))
  const look = value => {
    if (typeof value !== 'object' || value === null) return
    for (const [key, v] of Object.entries(value)) {
      if ((key === 'card' || key === 'secret') && Number.isInteger(v)) found.add(v)
      else look(v)
    }
  }
  look(view)
  return found
}

/** The rope shows for this long at most, in milliseconds, and for no more than half of the time for one decision. */
const ROPE = 20_000

/**
 * The end of the time of whoever decides, or null before that: {seat, spare, left, part}. Once the time for this decision is
 * over, `spare` is true and the time in reserve runs. `left` says how long that is, and `part` how much of the rope.
 * clock: as in an update. limit: as in the options of the room. used: milliseconds since the update.
 */
export function ropeOf(clock, limit, used) {
  const { seat, free_ms: free, reserve_ms: reserve } = clock ?? {}
  if (!limit || !Number.isInteger(seat)) return null
  const left = free - used
  const whole = Math.min(ROPE, limit.free_s * 500)
  if (left > whole) return null
  if (left > 0) return { seat, spare: false, left, part: left / whole }
  const rest = Math.max(0, (reserve[seat] ?? 0) + left)
  return { seat, spare: true, left: rest, part: limit.reserve_s ? Math.min(1, rest / (limit.reserve_s * 1000)) : 0 }
}

export class OnlineTable extends AnyTable {
  /**
   * online: the connection, which has a seat in a game.
   * settings: see autoChoice in game.js. The server answers by them.
   * learn(numbers): gets the definitions of these cards, which the view needs.
   * onChange: called with this table after every change, from the first update on.
   */
  constructor(online, settings, learn, onChange) {
    super()
    this.online = online
    this.settings = settings
    this.learn = learn
    this.onChange = onChange
    /** The update that the view draws, and the newest one. */
    this.state = null
    this.newest = null
    this.log = []
    this.error = null
    this.skip = null
    /** The state that we have answered, and whether the server takes long with it. */
    this.answered = null
    this.late = false
    /** Whether several answers are on their way, see `answerAll`. */
    this.busy = false
    // Only games on this computer have these.
    this.guests = {}
    this.thinking = null
    /** The bot that decides for the player, or null. */
    this.bot = this.me?.stand_in ?? null
    this.ends = [
      online.on('update', update => this.take(update)),
      online.on('seated', () => this.sendSettings()),
      online.on('status', () => this.changed()),
      online.on('room', () => {
        const [bot, away] = [this.me?.stand_in ?? null, this.away]
        if (this.bot === bot && this.wasAway === away) return
        Object.assign(this, { bot, wasAway: away })
        this.changed()
      }),
    ]
    this.sendSettings()
  }

  /** Our seat in the room. */
  get me() {
    const { room } = this.online
    return room.seats[room.you]
  }

  /** The name of whoever decides, if they are not connected and no bot does it for them. */
  get away() {
    const who = this.online.room.seats[this.state?.view.waiting_for]
    return who?.kind === 'player' && who.connected === false && !who.stand_in ? who.name : null
  }

  /** See Table in game.js. */
  get freeMulligan() {
    const { room, welcome } = this.online
    return welcome?.formats.find(f => f.id === room.options.format)?.config?.free_mulligan
  }

  /** True while a bot decides for the player. */
  get watching() {
    return this.bot !== null
  }

  /** True when the player has to decide now. */
  get myTurnToChoose() {
    return Boolean(this.state?.decision) && this.state === this.newest && this.state !== this.answered
      && !this.watching && this.online.connected
  }

  /** Why the player cannot decide at the moment, or null. */
  get note() {
    if (!this.online.connected) return 'There is no connection to the server.'
    if (this.watching) return 'A bot decides for you.'
    if (this.late) return 'Waiting for the server…'
    const { away, online: { room } } = this
    return away && `${away} is not connected.${room.host === room.you ? ' You can let a bot play for them.' : ''}`
  }

  changed() {
    // Between several answers, there is nothing to see but that the server takes long.
    if (this.state && !this.closed && (!this.busy || this.late)) this.onChange(this)
  }

  /** What is new in the game. Every update is the whole state, so only the newest one gets drawn. */
  async take(update) {
    const { match } = update
    if (match && match.game !== this.newest?.match?.game) this.newGame(match)
    if (update.missed) this.log.push('Some lines are missing here.')
    if (update.undone) this.log.push('The server went back to a moment before this. The game goes on from there.')
    this.hear(update.events, update.seat, update.names)
    this.hearShown(update, this.newest)
    this.newest = update
    this.renewStops()
    if (this.learning) return
    this.learning = true
    while (this.state !== this.newest && !this.closed) {
      const next = this.newest
      await Promise.race([this.learn(cardsIn(next)), wait(PATIENCE)]).catch(() => {})
      if (next !== this.newest) continue
      this.state = next
      this.error = null
      this.late = false
    }
    this.learning = false
    this.onState?.()
    if (!this.goOnQuietly()) this.changed()
  }

  /** The server doesn't know what the player doesn't want to be asked again, so this answers it. */
  goOnQuietly() {
    const option = this.busy || !this.myTurnToChoose ? undefined : this.lettingOption ?? this.quietOption
    if (option) this.answer('choose', { option: option.index })
    return Boolean(option)
  }

  /** Tells the server what it may answer. That counts from the next question on. */
  sendSettings() {
    const { stops, fullControl, autoPay } = this.settings
    this.sentStops = this.stopAt
    this.online.send({ type: 'prefs', stops, stop_at: this.sentStops, full_control: fullControl, auto_pay: autoPay, skip: this.skip })
  }

  /**
   * The stops that the server needs to know. It has no word for `settings.endTurn`. A stop says the same, but
   * it would also end the skipping, so the server hears of it when the player does not skip this turn.
   */
  get stopAt() {
    const { stopAt, endTurn } = this.settings
    const view = this.newest?.view
    if (!endTurn || (view && progress(view, this.skip) !== 'past')) return stopAt
    return { ...stopAt, mine: [...new Set([...stopAt.mine, 'postcombat_main'])] }
  }

  renewStops() {
    if (this.sentStops.mine.length !== this.stopAt.mine.length) this.sendSettings()
  }

  /** After the player changed the settings. */
  run() {
    this.sendSettings()
    this.changed()
  }

  /** Sends an answer to the question on the table. Resolves to whether the server took it. */
  async answer(type, fields) {
    const { state } = this
    this.answered = state
    this.error = null
    const slow = setTimeout(() => {
      this.late = this.answered === this.state
      this.changed()
    }, SHORT)
    try {
      await this.online.request(type, { ...fields, revision: state.revision, game: state.game })
      return true
    } catch (e) {
      // After a lost connection the game comes again by itself, and after "stale" it is on its way.
      const comes = ['connection', 'stale'].includes(e.code)
      if (this.answered === state && !comes) {
        this.answered = null
        this.error = sentence(e)
      }
      this.changed()
      return false
    } finally {
      clearTimeout(slow)
    }
  }

  async choose(option) {
    // A click can come from a page that was drawn before the newest question.
    if (!this.myTurnToChoose || !this.state.decision.options.includes(option)) return
    if (this.heed(option)) this.renewStops()
    await this.answer('choose', { option: option.index })
  }

  /** Gives one answer after the other. Each of `options` is looked up when the game has gone on. */
  async answerAll(options) {
    if (this.busy) return
    this.busy = true
    for (const option of options) {
      if (this.heed(option)) this.renewStops()
      const next = new Promise(done => { this.onState = done })
      if (!await this.answer('choose', { option: option.index })) break
      await Promise.race([next, wait(PATIENCE)])
    }
    this.busy = false
    if (!this.goOnQuietly()) this.changed()
  }

  /** See Table in game.js. */
  async payment(option) {
    if (!this.online.can('payment')) return null
    const { revision, game } = this.state
    const answer = await this.online.request('payment', { revision, game, ...(option && { option: option.index }) }).catch(() => null)
    return answer?.payment ?? null
  }

  get fightAhead() {
    return this.online.can('foresee_fight') ? super.fightAhead : null
  }

  /** See Table in game.js. */
  async foresee(ahead) {
    const { revision, game } = this.state
    return this.online.request('foresee_fight', { revision, game, ...ahead }).catch(() => null)
  }

  isBot(seat) {
    return this.online.room.seats[seat]?.kind === 'bot'
  }

  /** See Table in game.js. */
  nextCard(seat) {
    return this.online.nextCard(seat).catch(e => this.tell(e))
  }

  showHand(seat) {
    return this.online.showHand(seat).catch(e => this.tell(e))
  }

  /** Something went wrong that has nothing to do with a question. */
  tell(e) {
    this.log.push(`${sentence(e)}.`)
    this.changed()
  }

  async takeBack() {
    if (this.myTurnToChoose) await this.answer('take_back')
  }

  /** Passes until this step, or until the next turn, starting with the question on the table. */
  async skipTo(step) {
    const option = this.skipOption
    if (!option) return
    const skip = { turn: this.state.view.turn, ...(step && { step }) }
    if (progress(this.state.view, skip) !== 'before') return
    this.skip = skip
    this.sendSettings()
    await this.answer('choose', { option: option.index })
  }

  /**
   * Goes on with the next game of the match. deck: {main, sideboard} after sideboarding, as [name, count]. Without it,
   * it stays the same. If the server refuses it, `error` says why.
   */
  async nextGame(deck = null) {
    if (!this.nextIsMine || this.goesOn) return
    this.goesOn = true
    this.error = null
    try {
      await this.online.sideboard(deck)
    } catch (e) {
      this.error = sentence(e)
    }
    this.goesOn = false
    this.changed()
  }

  setFullControl(on) {
    this.settings.fullControl = on
    if (on) this.skip = null
    this.sendSettings()
  }

  concede() {
    // It is refused if the player is out already.
    this.online.request('concede').catch(() => {})
  }

  /** Gives up the whole match, also between two games. */
  concedeMatch() {
    this.online.request('concede_match').catch(() => {})
  }

  close() {
    this.closed = true
    for (const end of this.ends) end()
  }
}
