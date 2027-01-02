// A room on a server from taking a seat to leaving it: the lobby, the game, and what
// belongs to both, such as the chat. Names and chat come from strangers. h() never reads text as HTML.
import { Emotes, picture } from './emotes.js'
import { listOf } from './draft.js'
import { BUILT_IN, definitionOf } from './game.js'
import { copyButton, Lobby, refocus, signsOf } from './lobby.js'
import { officialSymbols } from './mana.js'
import { doing, OnlineDraftPage } from './online-draft.js'
import { OnlineTable, ropeOf, sentence } from './online-table.js'
import { packs } from './packs/index.js'
import { findPictures, findTokens, hold } from './pictures.js'
import { dropSeat, keepSeat } from './seats.js'
import { saved } from './storage.js'
import { ask, h, pictureKey, View } from './view.js'
import { listen, whyNot } from './voice.js'

/** The server lets a host help somebody who is here only after two minutes. */
const LONG = 121_000
/** And while decks are built, after ten. */
const LONG_FOR_DECKS = 601_000
const wait = ms => new Promise(done => setTimeout(done, ms))
const time = ms => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`

export class OnlinePage {
  /**
   * online: a connection that has a seat, or that comes back to one.
   * settings, onSettings: as for the view. saveRecord(view, record) gives the player a file.
   * onEnd(why): called when the player is out of the room, with a text for them or ''.
   * cards: what the page knows about decks for the server, see RoomCards in main.js.
   */
  constructor(root, online, { settings, onSettings, saveRecord, onEnd, cards }) {
    Object.assign(this, { online, settings, onSettings, saveRecord, onEnd, cards })
    this.looks = new ServerCards(online, cards)
    /** How loud everybody speaks, by seat. */
    this.levels = []
    this.banner = h('div.banner', { role: 'status', hidden: true })
    this.chat = new Chat(online, () => (this.game ?? this.draft)?.showUnread())
    this.voice = new VoiceBox(online, level => this.speaks(online.room?.you, level))
    this.emotes = new Emotes(online, { find: seat => this.element.querySelector(`.avatar.p${seat}`), onSent: () => this.game?.toggle('emoting', false) })
    this.place = h('div.place', {}, h('p.notice', {}, 'One moment…'))
    this.element = h('div.session', {}, this.banner, this.place, this.emotes.layer)
    root.replaceChildren(this.element)
    this.ends = [
      online.on('room', room => this.show(room)),
      online.on('draft', () => {
        this.draft?.news()
        if (this.game) this.expectDraft()
      }),
      online.on('status', status => this.showStatus(status)),
      online.on('voice', ({ seat, level }) => this.speaks(seat, level)),
      online.on('problem', e => this.chat.note(`${sentence(e)}.`)),
    ]
    this.clock = setInterval(() => this.tick(), 250)
    if (online.room) this.show(online.room)
  }

  show(room) {
    officialSymbols(Boolean(this.cards.packs[0].pictures))
    this.remember(room)
    this.levels.length = room.seats.length
    if (room.phase === 'playing' && this.game?.number !== room.game) {
      this.clear()
      this.game = new OnlineGame(this, room)
      // After the page was loaded again, this is still to do.
      if (room.options.draft) this.expectDraft()
      else this.looks.expect(saved('online-deck')?.list ?? '')
    } else if (room.phase === 'drafting') {
      if (!this.draft) this.openDraft(room)
    // Whoever still works on their deck can finish that.
    } else if (this.draft && !(room.drafted && this.draft.changing)) this.clear()
    if (!this.game && !this.draft && !this.lobby) {
      this.lobby = new Lobby(this.online, {
        chat: this.chat.element, voice: this.voice.element, cards: this.cards, onLeave: () => this.leave(),
        onDeck: list => this.looks.expect(list), onDraft: () => this.changeDeck(),
      })
      this.place.replaceChildren(this.lobby.element)
    }
    this.voice.update(room)
    this.emotes.update(room)
    this.lobby?.update(room)
    this.draft?.update(room)
    this.game?.update(room)
    this.levels.forEach((level, seat) => this.speaks(seat, level))
  }

  /** Keeps the way back, and says when the player has become the host. */
  remember({ room, seats, you, host, phase, drafted }) {
    const drafting = phase === 'drafting'
    const here = s => s.kind === 'player' && !s.left
    const others = seats.filter((s, i) => i !== you && here(s)).map(s => s.name)
    this.seat = this.online.seat ?? this.seat
    if (this.seat) keepSeat({ ...this.seat, room, name: seats[you].name, others, playing: phase === 'playing' || drafting, drafting, drafted })
    if (this.hosts === false && host === you) this.chat.note(`You are the host now.${phase === 'playing' || drafting ? '' : ' You choose the rules and start the game.'}`)
    this.hosts = host === you
  }

  /** Ends what is on the page. */
  clear() {
    this.game?.close()
    this.draft?.close()
    this.game = this.draft = this.lobby = null
  }

  /** From the end of a game or a draft back to the room. */
  toLobby() {
    this.clear()
    this.show(this.online.room)
  }

  openDraft(room, changing = false) {
    this.clear()
    this.draft = new OnlineDraft(this, room, changing)
  }

  /** After a draft, between the games. Until the player is done, the others wait. */
  async changeDeck() {
    try {
      await this.online.request('ready', { ready: false })
    } catch (e) {
      return this.chat.note(`${sentence(e)}.`)
    }
    this.openDraft(this.online.room, true)
    this.draft.update(this.online.room)
  }

  /** The cards that the player has from a draft. */
  expectDraft() {
    const { deck } = this.online.draft ?? {}
    if (deck) this.looks.expect(listOf(deck))
  }

  /** Shows at the names of a seat how loud somebody speaks there. */
  speaks(seat, level) {
    this.levels[seat] = level
    for (const name of this.element.querySelectorAll(`[data-voice="${seat}"]`)) {
      name.classList.toggle('speaks', level > 0)
      name.style.setProperty('--level', level)
    }
  }

  tick() {
    this.game?.showClock()
    this.draft?.showSlow()
    const { state, until } = this.online.status
    if (state === 'waiting') this.banner.firstChild.textContent = `${this.online.room ? 'The connection is lost' : 'The server cannot be reached'}. Trying again in ${Math.max(0, Math.ceil((until - Date.now()) / 1000))} s. `
  }

  showStatus({ state, why }) {
    const again = label => h('button', { type: 'button', onclick: () => this.online.comeBack().catch(() => {}) }, label)
    // The seat stays there, for later or for the other window.
    const out = () => h('button.quiet', { type: 'button', onclick: () => this.end('', true) }, 'Back to the start')
    // Coming back can fail before there is a room.
    this.seat = this.online.seat ?? this.seat
    this.banner.hidden = state === 'open'
    if (state === 'connecting') this.banner.replaceChildren('Connecting…')
    if (state === 'waiting') {
      // In the room, there are other ways out.
      this.banner.replaceChildren('', again('Try now'), ...(this.online.room ? [] : [out()]))
      this.tick()
    }
    if (state !== 'closed') return
    // The goodbye or the error says that the seat is gone.
    if (!this.online.seat) return this.end(why?.code === 'left' ? '' : ['token', 'no_room'].includes(why?.code) ? 'This game is over, or your seat was freed.' : `${sentence(why)}.`)
    if (why?.code === 'taken_over') return this.banner.replaceChildren('You play at this seat in another window now. ', again('Play here instead'), out())
    this.banner.replaceChildren(`${why ? sentence(why) : 'There is no connection'}. `, again('Try again'), out())
  }

  async leave() {
    const { room } = this.online
    const { table } = this.game ?? {}
    const { match, between } = table ?? {}
    const me = table?.state?.view.players[table.state.view.viewer]
    if (room?.phase === 'playing') {
      const out = !match && me?.lost
      const ways = match ? [...(between ? [] : [['Concede this game', 'game']]), ['Concede the match', 'match']]
        : out ? [] : [['Concede and stay in the room', 'game']]
      const answer = await ask(match ? 'Leave the match?' : 'Leave the game?', out ? 'You are out of this game. You can stay and watch.'
        : `Whoever leaves concedes the ${match ? 'match' : 'game'} and gives up their seat.${match ? ' You can also concede and stay.' : ''}`,
      [...ways, ['Leave for good', 'leave']])
      if (answer === 'game') return table?.concede()
      if (answer === 'match') return table?.concedeMatch()
      if (!answer) return
    }
    if (room?.phase === 'drafting' && !await ask('Leave the draft?', 'A bot goes on with your cards, and you cannot come back.', [['Leave for good', true]])) return
    await this.online.leave()
    // Without a connection, the server did not hear it, and there is no goodbye.
    this.end('')
  }

  /** keep: whether the seat is still the player's. */
  end(why, keep = false) {
    if (this.ended) return
    this.ended = true
    if (this.seat && !keep) dropSeat(this.seat)
    clearInterval(this.clock)
    for (const end of this.ends) end()
    this.looks.closed = true
    this.clear()
    this.voice.stop()
    this.online.forget()
    this.online.close()
    this.onEnd(why)
  }
}

// ---- The game ----

/**
 * What the view needs to know about cards: definitions from the server, and pictures. Those of the
 * player's own deck load while they wait in the room, all others when the cards come up, because
 * nobody knows before what the others play.
 */
class ServerCards {
  /** cards: see RoomCards in main.js. */
  constructor(online, cards) {
    this.online = online
    this.cards = cards
    this.explain = cards.explain
    /** Called when there is something new to show. */
    this.onNew = () => {}
    this.pictures = new Map()
    this.credit = packs.real?.credit
    this.printings = Object.assign({}, ...Object.values(packs).map(p => p.pictures?.printings))
    this.known = new Map()
    /** What to look up, by the key of the picture, as findPictures or findTokens take it. */
    this.wanted = new Map()
    this.definition = number => definitionOf(number, front => this.known.get(front) ?? unknown)
    /** The cards of the player's own deck by name, for sideboarding, where there are no numbers. */
    this.own = new Map()
    this.named = name => this.own.get(name) ?? null
  }

  async learn(numbers) {
    const fronts = [...numbers].map(n => n & 0xfffffff).filter(n => n < BUILT_IN && !this.known.has(n))
    if (!fronts.length) return
    await this.online.cards(fronts)
    for (const n of fronts) {
      const card = tidy(this.online.definitions.get(n))
      this.known.set(n, card)
      const { name, faces } = card
      const key = pictureKey(card)
      if (name) this.wanted.set(key, card.token ? { key, card } : { key, name, set: this.printings[name], faces: faces?.map(f => f.name) })
    }
    this.findPictures()
  }

  /** Loads the pictures of a deck and its tokens before its cards come up. */
  async expect(list) {
    try {
      const { cards, tokens } = await this.cards.pictures(list)
      for (const { name, definition } of cards) this.own.set(name, definition)
      for (const w of [...cards, ...tokens]) this.wanted.set(w.key, w)
    } catch (e) {
      console.warn('The pictures of this deck come later:', e)
    }
    this.findPictures()
  }

  async findPictures() {
    if (this.busy) return
    this.busy = true
    const use = (w, found) => hold(w, found, this.pictures).then(() => found.size && this.onNew())
    try {
      while (this.wanted.size && !this.closed) {
        const batch = [...this.wanted.values()].filter(({ key }) => !this.pictures.has(key))
        this.wanted.clear()
        await findPictures(batch.filter(w => !w.card), use)
        await findTokens(batch.filter(w => w.card), use)
        this.failed = false
      }
    } catch (e) {
      console.warn('No card pictures:', e)
      this.failed = true
      this.onNew()
    } finally {
      this.busy = false
    }
  }
}

const unknown = { name: '', types: [] }

/** A definition from the server without its empty fields, and with what the view counts on. */
function tidy(card) {
  const { name, types, faces, ...rest } = card ?? {}
  const sides = Array.isArray(faces) && faces.length ? { faces: faces.map(tidy) } : {}
  return {
    ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== null)), ...sides,
    name: typeof name === 'string' ? name : '', types: Array.isArray(types) ? types : [],
  }
}

/** What is around a game or a draft: the bar with the others, and the panels for the chat and the rest. */
class Around {
  constructor(page, room, kind) {
    const { online } = page
    this.page = page
    this.online = online
    /** What a bot can do here for somebody. */
    this.does = kind === 'drafting' ? 'draft' : 'play'
    this.people = h('ul.people')
    this.standIn = h('button.quiet', { type: 'button', onclick: () => this.letBot(online.room.you, online.room.seats[online.room.you].stand_in ? null : online.welcome.bots[0]) })
    this.voiceButton = h('button.quiet', { type: 'button', onclick: () => this.toggle('voicing') }, 'Voice')
    this.emoteButton = h('button.quiet.show-emotes', { type: 'button', title: 'Emotes', 'aria-label': 'Emotes', hidden: !page.emotes.possible || kind === 'drafting', onclick: () => this.toggle('emoting') }, picture('nice'), h('span', {}, 'Emotes'))
    this.chatButton = h('button.quiet', { type: 'button', onclick: () => this.toggle('chatting') }, 'Chat')
    this.bar = h('header.bar', {}, h('span.small', { title: 'The code of this room' }, online.seat.room), this.people,
      h('div.buttons', {}, this.standIn, this.voiceButton, this.emoteButton, this.chatButton, h('button.quiet', { type: 'button', onclick: () => page.leave() }, 'Leave')))
    this.place = h('div.place')
    this.element = h(`div.online.${kind}`, {
      onpointerdown: e => { if (!e.target.closest('.bar, .for-emotes')) this.toggle('emoting', false) },
    }, this.bar, this.place, h('div.panel.for-voice', {}, page.voice.element), h('div.panel.for-emotes', {}, page.emotes.element), h('div.panel.for-chat', {}, page.chat.element))
    page.place.replaceChildren(this.element)
  }

  /** more(seat, number): what else stands at a name. */
  update(room, more) {
    const host = room.host === room.you
    const { key } = document.activeElement?.dataset ?? {}
    this.people.replaceChildren(...room.seats.map((s, i) => s.kind !== 'free' && h('li', { 'data-voice': i },
      h(`strong.name.p${i}`, { title: s.name }, s.name),
      signsOf(s),
      more(s, i),
      host && i !== room.you && s.kind === 'player' && !s.left ? h('button.quiet', {
        type: 'button', 'data-key': `bot ${i}`, 'data-help': i, title: s.stand_in ? `${s.name} decides again` : `A bot decides for ${s.name} until they come back`,
        onclick: () => this.letBot(i, s.stand_in ? null : this.online.welcome.bots[0]),
      }, s.stand_in ? 'Stop the bot' : `Let a bot ${this.does}`) : null)).filter(Boolean))
    if (key) this.people.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus()
    const me = room.seats[room.you]
    this.standIn.textContent = me.stand_in ? 'Decide myself again' : `Let a bot ${this.does} for me`
    this.standIn.className = me.stand_in ? 'main' : 'quiet'
  }

  async letBot(seat, bot) {
    try {
      await this.online.request('stand_in', { seat, bot })
    } catch (e) {
      this.page.chat.note(`${sentence(e)}.`)
    }
  }

  /** Shows the host who keeps everybody waiting. slow(seat): whether it is that one. */
  offerHelp(slow) {
    for (const button of this.people.querySelectorAll('[data-help]')) {
      const s = this.online.room.seats[button.dataset.help]
      button.hidden = s.connected && !slow(Number(button.dataset.help)) || Boolean(s.stand_in && s.connected)
    }
  }

  /** on: whether it shall be open, or nothing to change that. */
  toggle(name, on) {
    if (on !== undefined && on === this.element.classList.contains(name)) return false
    const open = this.element.classList.toggle(name)
    // These two lie in the same place.
    if (open && name !== 'chatting') this.toggle(name === 'voicing' ? 'emoting' : 'voicing', false)
    for (const [button, its] of [[this.voiceButton, 'voicing'], [this.emoteButton, 'emoting'], [this.chatButton, 'chatting']]) button.setAttribute('aria-expanded', this.element.classList.contains(its))
    if (name === 'chatting') {
      if (open) this.page.chat.opened()
      this.showUnread()
    }
    return true
  }

  showUnread() {
    const { chat } = this.page
    if (this.element.classList.contains('chatting')) chat.unread = 0
    this.chatButton.textContent = chat.unread ? `Chat (${chat.unread})` : 'Chat'
    this.chatButton.className = chat.unread ? 'main' : 'quiet'
  }
}

class OnlineDraft extends Around {
  /** changing: the draft is over, and the player wants another deck from their cards. */
  constructor(page, room, changing) {
    super(page, room, 'drafting')
    this.slow = []
    /** Whether the draft is over for all others. */
    this.back = changing
    this.way = { onLeave: () => page.toLobby(), leave: 'Back to the room' }
    const place = h('div.notice', {}, h('p', { role: 'status' }, 'The packs are being opened…'))
    this.place.append(place)
    const { set } = room.options.draft
    const title = this.online.welcome.sets?.find(s => s.code === set)?.name ?? set
    const { pictures } = page.looks
    page.cards.draft(set, pictures, () => this.view?.drawSoon()).then(({ cardOf, credit }) => {
      this.open = () => {
        this.view = new OnlineDraftPage(this.place, {
          online: this.online, title, credit, cardOf, explain: page.looks.explain, pictures, changing,
          onDone: () => { if (this.online.room.phase !== 'drafting') page.toLobby() },
          onDraw: () => this.view && this.showPeople(),
          ...(changing && this.way),
        })
      }
      this.news()
    }).catch(e => {
      console.warn('The draft does not open:', e)
      place.replaceChildren(h('p.problem', { role: 'alert' }, `The cards did not load: ${e.message} Load this page again. Your seat stays yours.`))
    })
  }

  /** Whether the player works on a deck that was ready already. */
  get changing() {
    return Boolean(this.view?.changing || this.view?.busy || this.back)
  }

  /** The cards of this page and the draft of the server come in any order. */
  news() {
    if (this.closed || !this.online.draft) return
    if (this.open && !this.view) this.open()
    else this.view?.news()
    this.update(this.online.room)
  }

  update(room) {
    const { draft } = this.online
    if (this.closed || !draft) return
    const seatOf = ({ name }) => draft.seats.find(s => s.name === name)
    // Since when somebody does the same thing.
    room.seats.forEach((s, i) => {
      const { cards, packs, ready } = seatOf(s) ?? {}
      const todo = draft.stage === 'picking' ? packs > 0 && cards : !ready && 'deck'
      if (this.slow[i]?.todo !== todo) this.slow[i] = { todo, since: Date.now() }
      this.slow[i].ready = ready
    })
    this.standIn.hidden = room.phase !== 'drafting'
    if (room.phase !== 'drafting' && !this.back && !this.view?.busy) {
      // Everybody else is done, and waits now.
      this.back = true
      Object.assign(this.view, this.way).draw()
      this.online.request('ready', { ready: false }).catch(() => {})
    }
    document.title = draft.pack ? '● Your pick' : pageTitle
    this.showPeople()
  }

  /** Who is there, and what they do. */
  showPeople() {
    const { draft, room } = this.online
    if (this.closed || !draft) return
    super.update(room, (s, i) => {
      const seat = draft.seats.find(one => one.name === s.name)
      return seat && h('span.small', {}, i === room.you && this.view?.rebuilds ? 'builds a deck' : doing(draft, seat))
    })
    this.showSlow()
  }

  showSlow() {
    this.offerHelp(seat => {
      const { todo, since } = this.slow[seat] ?? {}
      return todo !== false && Date.now() - since > (todo === 'deck' ? LONG_FOR_DECKS : LONG)
    })
    for (const button of this.people.querySelectorAll('[data-help]')) if (this.slow[button.dataset.help]?.ready) button.hidden = true
  }

  toggle(name, on) {
    const done = super.toggle(name, on)
    if (done && name === 'chatting' && this.element.classList.contains(name)) this.page.chat.input.focus()
    return done
  }

  close() {
    this.closed = true
    document.title = pageTitle
  }
}

class OnlineGame extends Around {
  constructor(page, room) {
    super(page, room, 'playing')
    const { online, settings } = page
    this.number = room.game
    this.cards = page.looks
    this.cards.onNew = () => this.view.drawSoon()
    settings.fullControl = false
    /** When the newest update came, which has the clock. */
    this.clockAt = performance.now()
    const table = this.place
    table.append(h('p.notice', {}, 'The cards are being dealt…'))
    this.rope = h('div.rope', { hidden: true }, h('i'), h('b'))
    this.element.append(this.rope)
    // On a small screen, the chat would take too much from the log.
    if (innerHeight >= 800 && innerWidth > 820) this.toggle('chatting')

    this.view = new View(table, {
      looks: this.cards, next: 'Back to the room',
      onLeave: () => page.toLobby(),
      onSettings: () => { page.onSettings(); this.table.sendSettings() },
      onDraw: () => this.signs(),
      // The chat lies on that panel.
      onFold: open => { if (!open && this.element.classList.contains('chatting')) this.toggle('chatting') },
      onSave: () => online.record().then(record => page.saveRecord(this.view, JSON.stringify(record)), e => this.view.showText('The record did not come', `${sentence(e)}.`)),
    })
    this.table = new OnlineTable(online, settings, numbers => this.cards.learn(numbers), () => this.drawSoon())
  }

  /** With fast bots, several updates can come before the browser shows one of them. */
  drawSoon() {
    const { state, between } = this.table
    document.title = state.view.result && !between ? 'The game is over' : this.table.myTurnToChoose || this.table.nextIsMine ? '● Your move' : pageTitle
    // Between two games of a match, it can be both of them.
    const waiting = JSON.stringify(between ? [state.match.game, between.ready] : state.view.waiting_for)
    if (this.waiting !== waiting) [this.waiting, this.since] = [waiting, Date.now()]
    // Not everything that is drawn is news from the server.
    if (this.clockOf !== this.online.update) [this.clockOf, this.clockAt] = [this.online.update, performance.now()]
    this.frame ??= requestAnimationFrame(() => {
      this.frame = null
      if (this.closed) return
      try {
        this.view.draw(this.table)
      } catch (e) {
        console.error(e)
        this.table.log.push('This page could not draw the game. Please load it again.')
      }
    })
  }

  update(room) {
    super.update(room, (s, i) => h('time', { 'data-clock': i }))
    this.signs()
    this.showClock()
  }

  /** Puts signs on the players at the table, too. The view draws these anew after every change. */
  signs() {
    const { room } = this.online
    const { view, match } = this.table?.state ?? {}
    this.standIn.hidden = room.phase !== 'playing' || Boolean(!match && view?.players[view.viewer].lost)
    for (const [i, s] of room.seats.entries()) {
      const avatar = this.element.querySelector(`.avatar.p${i}`)
      if (!avatar) continue
      avatar.dataset.voice = i
      avatar.querySelector('.sign')?.remove()
      const [sign] = s.kind === 'player' ? signsOf(s) : []
      // There is little room here. The bar says more.
      if (sign) avatar.append(sign)
      if (sign && s.stand_in) sign.textContent = 'bot'
      this.page.speaks(i, this.page.levels[i] ?? 0)
    }
    this.page.emotes.place()
    this.showRope()
  }

  /** Time runs on here until the next update. Also shows the host who keeps everybody waiting. */
  showClock() {
    const { room, update } = this.online
    const waits = Date.now() - this.since > LONG
    const { between, state } = this.table ?? {}
    const slow = seat => (between ? !between.ready[seat] : state?.view.waiting_for === seat)
    this.offerHelp(seat => waits && slow(seat))
    this.showRope()
    const clock = update?.clock
    if (!clock || room.phase !== 'playing') return
    const used = performance.now() - this.clockAt
    for (const el of this.people.querySelectorAll('[data-clock]')) {
      const seat = Number(el.dataset.clock)
      if (between) {
        // Whoever is not ready in time keeps their deck.
        el.textContent = between.ready[seat] || !Number.isFinite(clock.sideboard_ms) ? '' : time(Math.max(0, clock.sideboard_ms - used))
        continue
      }
      const on = clock.seat === seat
      const free = on ? Math.max(0, clock.free_ms - used) : 0
      const reserve = Math.max(0, (clock.reserve_ms[seat] ?? 0) - (on ? Math.max(0, used - clock.free_ms) : 0))
      el.textContent = free ? `${time(free)} + ${time(reserve)}` : time(reserve)
      el.title = 'Time left. What is before the + comes back with every decision'
      el.className = on ? (free + reserve < 15_000 ? 'on short' : 'on') : ''
    }
  }

  /** The end of somebody's time, as a rope that burns down between them and the others. */
  showRope() {
    const { room, update } = this.online
    const rope = room.phase === 'playing' && !this.table?.between && ropeOf(update?.clock, room.options.clock, performance.now() - this.clockAt)
    const avatar = rope && this.element.querySelector(`.avatar.p${rope.seat}`)
    this.rope.hidden = !avatar
    if (!avatar) return
    // The player's own one is above the question. On a phone, the cards of some opponents are not on the page.
    const mine = rope.seat === room.you
    const area = (mine ? this.element.querySelector('.prompt') : avatar.closest('.area')).getBoundingClientRect()
    const at = area.width ? area : avatar.getBoundingClientRect()
    Object.assign(this.rope.style, { left: `${at.left}px`, width: `${at.width}px`, top: `${mine ? at.top : at.bottom}px` })
    this.rope.style.setProperty('--part', rope.part)
    this.rope.classList.toggle('spare', rope.spare)
    this.rope.lastChild.textContent = rope.spare ? time(rope.left) : ''
  }

  toggle(name, on) {
    const done = super.toggle(name, on)
    if (!done || name !== 'chatting' || !this.view) return done
    const open = this.element.classList.contains(name)
    if (open && this.table?.state && !this.table.settings.panel) this.view.setPanel(true)
    this.view.onResize()
    if (open) this.page.chat.input.focus()
    return done
  }

  close() {
    this.closed = true
    this.page.emotes.close()
    this.cards.onNew = () => {}
    document.title = pageTitle
    this.table.close()
    this.view.destroy()
  }
}

const pageTitle = document.title

// ---- Chat and voice ----

class Chat {
  /** onNew is called after each new line. */
  constructor(online, onNew) {
    this.unread = 0
    this.lines = h('ol', { role: 'log', 'aria-label': 'Chat' })
    this.input = h('input', { maxLength: 300, placeholder: 'Write to everybody', 'aria-label': 'Write to everybody', autocomplete: 'off', onkeydown: e => {
      if (e.key === 'Enter' && !e.isComposing) send()
      // Back to the game, where keys do something else.
      if (e.key === 'Escape') this.input.blur()
    } })
    const send = async () => {
      const text = this.input.value.trim()
      if (!text) return
      this.input.value = ''
      try {
        await online.request('say', { text })
      } catch (e) {
        this.input.value ||= text
        this.note(`${sentence(e)}.`)
      }
    }
    this.element = h('section.chat', {}, this.lines, h('div.search', {}, this.input, h('button', { type: 'button', onclick: send }, 'Send')))
    online.chat.forEach(line => this.say(line))
    // Whoever comes back gets the last lines again.
    online.on('seated', () => { this.lines.replaceChildren(); this.again = true })
    online.on('room', () => { this.again = false })
    online.on('said', line => {
      this.say(line)
      if (!this.again && line.seat !== online.room?.you) this.unread++
      onNew()
    })
  }

  say({ seat, name, text }) {
    this.add(h('li', {}, h(`strong.p${seat}`, {}, name), ' ', text))
  }

  add(line) {
    const { lines } = this
    const follows = lines.scrollHeight - lines.scrollTop - lines.clientHeight < 30
    lines.append(line)
    while (lines.children.length > 300) lines.firstChild.remove()
    if (follows) this.opened()
  }

  /** Something from the page or the server, not from a player. */
  note(text) {
    this.add(h('li.small', {}, text))
  }

  opened() {
    this.lines.scrollTop = this.lines.scrollHeight
  }
}

class VoiceBox {
  /** onLevel(level): how loud the player here speaks. */
  constructor(online, onLevel) {
    this.online = online
    this.onLevel = onLevel
    const problem = whyNot()
    this.switch = h('button.switch', { type: 'button', role: 'switch', 'aria-checked': false, disabled: Boolean(problem), onclick: () => this.toggle() }, h('i'), 'Show others when I speak')
    this.problem = h('p.problem', { role: 'alert' })
    this.key = h('div.key', { hidden: true }, h('button.quiet', { type: 'button', onclick: () => this.showKey() }, 'Key for Discord'))
    this.element = h('section.voice', {}, this.switch,
      h('p.small', {}, 'Nobody hears you through this page. It is for people who talk in another program meanwhile, and shows everybody here who is speaking. Only a number for how loud you are leaves your browser, never the sound.'),
      problem ? h('p.small', {}, problem) : null, this.problem, this.key)
  }

  update(room) {
    this.key.hidden = room.host !== room.you
  }

  async toggle() {
    this.problem.textContent = ''
    if (this.end) return this.stop()
    this.switch.disabled = true
    try {
      this.end = await listen(level => {
        this.online.voice(level)
        this.onLevel(level)
      }, () => this.stop())
      this.switch.setAttribute('aria-checked', true)
    } catch (e) {
      this.problem.textContent = e.message
    }
    this.switch.disabled = false
    refocus(this.switch)
  }

  stop() {
    if (!this.end) return
    this.end()
    this.end = null
    this.switch.setAttribute('aria-checked', false)
    this.online.voice(0)
    this.onLevel(0)
  }

  /** For a program of the host's own that knows who speaks. */
  async showKey() {
    this.problem.textContent = ''
    try {
      const key = await this.online.voiceKey()
      const all = { Server: this.online.url, Room: this.online.seat.room, Key: key }
      const text = Object.entries(all).map(([name, value]) => `${name}: ${value}`).join('\n')
      this.key.replaceChildren(
        h('p.small', {}, 'For a Discord bot of yours that hears the voice channel and tells the server who speaks. In Discord, type /listen and paste all of this into "key". Show it to nobody else. A new one turns this one out.'),
        h('textarea', { readOnly: true, rows: 3, value: text, 'aria-label': 'For the Discord bot', onfocus: e => e.target.select() }),
        h('div.buttons', {}, copyButton('Copy', () => text), h('button.quiet', { type: 'button', onclick: () => this.showKey() }, 'New key')))
      refocus(this.key.querySelector('button'))
    } catch (e) {
      this.problem.textContent = `${sentence(e)}.`
    }
  }
}
