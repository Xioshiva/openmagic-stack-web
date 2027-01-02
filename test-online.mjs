// Plays games with others, without a page:
//   node test-online.mjs                   on a small stand-in for the server, written in JavaScript
//   node test-online.mjs PATH_TO_SERVER    on a real one, from openmagic-stack-online
// The stand-in needs nothing but the engine that this page has anyway.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import init, * as engine from './engine/crates/wasm/pkg/rules_wasm.js'
import { addLands } from './draft.js'
import { BUILT_IN, autoChoice, definitionOf, kindOf, steps } from './game.js'
import { whyOut } from './news.js'
import { Online } from './online.js'
import { doing, OnlineDrafting } from './online-draft.js'
import { cardsIn, OnlineTable, ropeOf } from './online-table.js'
import { packs } from './packs/index.js'
import starter from './packs/starter.js'
import { loudness, Speech } from './voice.js'

const wait = ms => new Promise(done => setTimeout(done, ms))

/** Waits until something is so, but not for ever. */
async function until(what, test) {
  const end = Date.now() + 20_000
  while (!test()) {
    assert(Date.now() < end, `waited too long for ${what}`)
    await wait(5)
  }
}

const program = process.argv[2]
// A port of its own for each run of this test.
const address = program ? `127.0.0.1:${20000 + process.pid % 10000}` : 'stand-in'

// ---- The stand-in ----

/** One room with two seats and no bots. It says what docs/PROTOCOL.md of the server says, as far as a game needs it. */
const newRoom = () => ({ seats: [], game: null, draft: null, number: 0, seen: [0, 0], options: { format: 'open', seats: 2, best_of: 1 } })
let room = newRoom()
/** The text of the set that somebody drafts on the stand-in. */
let set

class StandInSocket {
  constructor() {
    this.readyState = 0
    setTimeout(() => { this.readyState = 1; this.onopen?.() })
  }

  send(text) {
    setTimeout(() => this.readyState === 1 && this.read(JSON.parse(text)))
  }

  close() {
    this.readyState = 3
    if (room.seats[this.seat]?.socket === this) room.seats[this.seat].socket = null
  }

  /** As when a cable is cut. */
  cut() {
    this.close()
    setTimeout(() => this.onclose?.({}))
  }

  takenOver() {
    this.say({ type: 'bye', code: 'taken_over', message: 'somebody came back to this seat' })
    setTimeout(() => this.cut())
  }

  say(message) {
    const text = JSON.stringify(message)
    const data = text.length < 1024 ? text : Uint8Array.from(gzipSync(text)).buffer
    setTimeout(() => this.onmessage?.({ data }))
  }

  read({ type, id, ...m }) {
    const seat = room.seats[this.seat]
    const done = () => this.say({ type: 'done', id })
    const act = request => {
      const answer = JSON.parse(room.game.handle(this.seat, JSON.stringify(request)))
      if (answer.type === 'error') return this.say({ ...answer, id })
      done()
      goOn()
    }
    switch (type) {
      case 'hello':
        this.say({ type: 'welcome', protocol: 1, server: 'stand-in', formats: JSON.parse(engine.formats()), bots: ['rules'], cards: 0, key_needed: false, can: ['after', 'draft', 'emote', 'foresee_fight', 'payment'], sets: [{ code: 'fdn', name: 'Foundations' }] })
        return done()
      case 'create': case 'join':
        if (type === 'create') room = newRoom()
        Object.assign(room.options, m.options)
        this.seat = room.seats.length
        room.seats.push({ name: m.name, token: `secret ${this.seat}`, socket: this, prefs: null })
        this.say({ type: 'seated', room: 'AAAAAA', seat: this.seat, token: `secret ${this.seat}` })
        done()
        return showRoom()
      case 'resume':
        this.seat = room.seats.findIndex(s => s.token === m.token)
        room.seats[this.seat].socket?.takenOver()
        room.seats[this.seat].socket = this
        room.seen[this.seat] = (m.game ?? room.number) === room.number ? m.seen : 0
        this.say({ type: 'seated', room: 'AAAAAA', seat: this.seat, token: m.token })
        done()
        showRoom()
        showDraft(this.seat)
        return room.game && show(this.seat)
      case 'deck': seat.deck = JSON.parse(engine.parseDeck(m.list)); return done()
      case 'options':
        Object.assign(room.options, m.options)
        done()
        return showRoom()
      case 'prefs': seat.prefs = m; return
      case 'start':
        if (room.options.draft && !drafted()) {
          const [bot] = JSON.parse(engine.draftBots())
          const seats = Array.from({ length: room.options.draft.seats }, (_, i) => room.seats[i] ? { name: room.seats[i].name } : { name: `Bot ${i}`, bot })
          room.draft = new engine.DraftSession(`{"sets":[${set},${set},${set}],"seed":"7","seats":${JSON.stringify(seats)}}`)
          done()
          showRoom()
          return showDraft()
        }
        room.number++
        room.game = new engine.GameSession(JSON.stringify({
          format: room.draft ? 'limited' : 'open', seed: room.number, best_of: room.options.best_of,
          seats: room.seats.map(({ name, deck }, i) => ({ name, deck: room.draft ? JSON.parse(room.draft.deck(i)) : deck }))
        }))
        room.seen = [0, 0]
        room.asked = -1
        done()
        showRoom()
        return goOn()
      case 'pick': case 'draft_deck': {
        const answer = JSON.parse(room.draft.handle(this.seat, JSON.stringify(type === 'pick' ? { type, revision: m.revision, card: m.card } : { type: 'deck', main: m.main })))
        if (answer.type === 'error') return this.say({ ...answer, id })
        done()
        showDraft()
        return drafted() && showRoom()
      }
      case 'draft_advice':
        this.say({ ...JSON.parse(room.draft.handle(this.seat, '{"type":"ask_bot"}')), type, id })
        return done()
      case 'draft_again':
        room.draft = null
        done()
        return showRoom()
      case 'choose': return act({ type, revision: m.revision, option: m.option })
      case 'take_back': return act({ type, revision: m.revision })
      case 'concede': case 'concede_match': case 'next_card': case 'show_hand': return act({ type })
      case 'emote':
        for (const s of room.seats) s.socket?.say({ type: 'emoted', seat: this.seat, emote: m.emote })
        return done()
      case 'payment': case 'foresee_fight':
        this.say({ ...JSON.parse(room.game.handle(this.seat, JSON.stringify({ type, revision: m.revision, option: m.option, plan: m.plan }))), id })
        return done()
      case 'sideboard': return act({ type, main: m.main, sideboard: m.sideboard })
      case 'cards': {
        const names = JSON.parse(engine.cardNames())
        this.say({ type: 'cards', cards: Object.fromEntries(m.cards.map(n => [n, JSON.parse(engine.card(names[n]))])) })
        return done()
      }
      default: return this.say({ type: 'error', id, code: 'bad_request', message: `the stand-in does not know ${type}` })
    }
  }
}

function showRoom() {
  const seats = room.seats.map(s => ({ kind: 'player', name: s.name, connected: Boolean(s.socket), ready: true, deck: null, stand_in: null, left: false }))
  const phase = room.draft && !drafted() ? 'drafting' : !room.game ? 'lobby' : room.game.waitingFor() === undefined ? 'over' : 'playing'
  room.seats.forEach((s, you) => s.socket?.say({ type: 'room', room: 'AAAAAA', phase, game: room.number, host: 0, you, options: room.options, seats, ...(drafted() && { drafted: true }) }))
}

/** Whether everybody has a deck from a draft. */
const drafted = () => room.draft !== null && room.seats.every((_, i) => room.draft.deck(i))

/** Shows the draft to everybody, or to one seat. */
function showDraft(only) {
  if (!room.draft) return
  room.seats.forEach((s, i) => (only ?? i) === i && s.socket?.say(JSON.parse(room.draft.handle(i, '{"type":"look"}'))))
}

const look = seat => JSON.parse(room.game.handle(seat, JSON.stringify({ type: 'look', seen: room.seen[seat] })))

function show(seat) {
  const update = look(seat)
  if (!room.seats[seat].socket) return
  room.seen[seat] = update.seen
  room.seats[seat].socket.say({ ...update, game: room.number })
}

/** Answers what the players left to the server, by the same rules as the page does it in a game alone. */
function goOn() {
  for (let seat; (seat = room.game.waitingFor()) !== undefined;) {
    const { prefs } = room.seats[seat]
    const update = look(seat)
    const settings = prefs && { stops: prefs.stops, stopAt: prefs.stop_at, fullControl: prefs.full_control, autoPay: prefs.auto_pay }
    // Between two games of a match, it waits for a deck.
    const option = update.decision && room.asked !== update.revision && prefs && autoChoice(update, settings, prefs.skip)
    room.asked = update.revision
    if (!option) break
    room.game.handle(seat, JSON.stringify({ type: 'choose', revision: update.revision, option: option.index }))
  }
  if (room.game.waitingFor() === undefined) showRoom()
  show(0)
  show(1)
}

// ---- The tests ----

setTimeout(() => { throw new Error('the test hangs') }, 90_000).unref()

const sockets = new Set()
if (!program) globalThis.WebSocket = StandInSocket
globalThis.WebSocket = class extends globalThis.WebSocket {
  constructor(url) { super(url); sockets.add(this) }
}

await init({ module_or_path: await readFile(new URL('./engine/crates/wasm/pkg/rules_wasm_bg.wasm', import.meta.url)) })

/** Somebody with a page, as far as there is one without drawing. */
class Player {
  constructor(name) {
    this.online = new Online(address, { client: 'test-online', waits: Array(40).fill(20) })
    this.name = name
    this.draws = 0
    this.settings = { stops: 'useful', stopAt: { mine: [], theirs: [] }, fullControl: false, autoPay: true }
    this.known = new Map()
    this.news = () => {}
    this.online.on('room', room => {
      if (room.phase !== 'playing' || this.game === room.game) return
      this.game = room.game
      this.sit()
    })
  }

  sit() {
    this.table = new OnlineTable(this.online, this.settings, async numbers => {
      const fronts = [...numbers].map(n => n & 0xfffffff).filter(n => n < BUILT_IN)
      await this.online.cards(fronts)
      for (const n of fronts) this.known.set(n, this.online.definitions.get(n))
    }, table => {
      this.draws++
      // What the view needs is there before it draws.
      for (const c of [...table.state.view.hand, ...table.state.view.battlefield]) {
        assert(definitionOf(c.card, n => this.known.get(n)).name !== undefined)
      }
      this.news()
    })
  }

  /** Waits until it is this player's turn to choose, or the game is over. Resolves to whether it is. */
  async turn() {
    const end = Date.now() + 20_000
    while (!this.table.myTurnToChoose) {
      if (this.table.state?.view.result) return false
      assert(Date.now() < end, `${this.name} waits for too long`)
      await Promise.race([new Promise(done => { this.news = done }), wait(200)])
    }
    return true
  }
}

const lists = { fight: starter.decks['Red and green: creatures and burn'], study: '30 Island\n30 Deep Study', altar: '30 Swamp\n30 Altar Fanatic' }

async function start(players, list = lists.fight) {
  const before = players[0].game
  for (const p of players) await p.online.request('deck', { list })
  if (program) for (const p of players) await p.online.request('ready', { ready: true })
  await players[0].online.request('start')
  await until('the next game', () => players.every(p => p.game !== before && p.online.update?.game === p.game))
}

/** Plays a whole game, by what comes up. `each` is called before every decision. */
async function play(players, each = () => {}) {
  const did = { attacks: 0, blocks: 0, skips: 0, back: 0, paid: 0, foreseen: 0, choices: 0 }
  const person = async p => {
    for (let step = 0; await p.turn(); step++) {
      const { table } = p
      if (await each(p, step)) continue
      const { options } = table.state.decision
      const before = table.state
      if (table.state.can_take_back && step % 7 === 0) {
        await table.takeBack()
        did.back++
      } else if (table.fightAsked && step % 7) {
        // The plan is made here, and the server hears of it when the fight begins.
        if (step % 2) table.pickAll()
        else for (const o of options.filter(o => o.choice !== 'done').slice(0, 1 + step % 4)) table.toggleFight(o)
        if (!table.canFight) table.toggleFight(options[0])
        assert.equal(table.state, before)
        const count = table.planned.length
        const { combat, fightAhead } = table
        const fight = fightAhead && await table.foresee(fightAhead)
        assert(!fight || Array.isArray(fight.gone) && fight.players.every(p => Number.isInteger(p.life)))
        if (fight) did.foreseen++
        if (table.state !== before) continue
        const draws = p.draws
        const done = table.fight()
        // Another click while the answers are on their way does nothing.
        table.fight()
        table.toggleFight(options.at(-1))
        await done
        // Some attackers may need more blockers than the plan gave them. Or the cable was cut (see below), and the rest of the plan is still there.
        if (table.fightAsked && table.state.view.turn === before.view.turn && table.myTurnToChoose) {
          assert(table.error || step < 13)
          table.error = null
        } else {
          assert(p.draws > draws)
          if (count && combat.some(a => !a.blockers.length)) did.attacks++
          else if (count) did.blocks++
        }
      } else if (step % 29 === 28 && table.skipOption) {
        await table.skipTo(step % 2 ? undefined : steps[step % steps.length])
        did.skips++
      } else {
        const option = options.find(o => o.choice.play_land) ?? options[(step * 7) % options.length]
        // Not every server knows this question, and that is no problem for the page.
        const payment = await table.payment(option)
        assert(payment === null || (option.choice.cast ?? option.choice.activate) && Array.isArray(payment.objects))
        if (payment) did.paid++
        // Meanwhile the same question can have come again.
        if (table.state !== before) continue
        assert.equal(table.error, null)
        const answer = table.choose(option)
        // A double click counts once.
        assert(!table.myTurnToChoose)
        table.choose(option)
        await answer
      }
      if (table.error) assert(table.state !== before, table.error)
      did.choices++
    }
  }
  await Promise.all(players.map(person))
  return did
}

/**
 * Ann scries: one answer for both cards, which goes out as several messages. Nothing is drawn in
 * between, and then she draws the cards that she kept on top.
 */
async function scry(players) {
  const [ann, ben] = players
  await start(players, lists.study)
  const ways = [[[1, 0], []], [[0], [1]], [[], [1, 0]], [[0, 1], []]]
  while (ways.length) {
    await wait(1)
    if (ben.table.myTurnToChoose) await ben.table.choose(easy(ben.table))
    const { table } = ann
    if (!table.myTurnToChoose) continue
    if (!table.toOrder) {
      const { options } = table.state.decision
      await table.choose(options.find(o => o.choice.play_land || o.choice.cast) ?? easy(table))
      assert.equal(table.error, null)
      continue
    }
    const { cards, away } = table.toOrder
    assert.deepEqual([away, cards.length], ['bottom', 2])
    const { view } = table.state
    const nameOf = id => view.looking_at.find(c => c.id === id).now.name
    const [stay, go] = ways.shift().map(list => list.map(i => cards[i]))
    const { draws } = ann
    const done = table.putBack(stay, go)
    // Another click while the answers are on their way does nothing.
    table.putBack(go, stay)
    await done
    assert.deepEqual([table.error, ann.draws], [null, draws + 1])
    const drawn = table.state.view.hand.slice(view.hand.length).map(c => c.now.name)
    assert.equal(drawn.length, 2)
    assert.deepEqual(drawn.slice(0, stay.length), stay.map(nameOf))
  }
  ann.table.concede()
  await until('the end', () => players.every(p => p.table.state.view.result))
  for (const p of players) p.table.close()
}

/** Ann takes two mulligans and chooses two cards for the bottom. The server hears of it when she ends the mulligan. */
async function mulligan(players) {
  const [ann, ben] = players
  await start(players, lists.study)
  const hand = () => ann.table.state.view.hand.map(c => c.id)
  while (ann.table.mulligans < 2 || !ann.table.myTurnToChoose) {
    if (ben.table.myTurnToChoose) await ben.table.choose(easy(ben.table))
    if (ann.table.myTurnToChoose) await ann.table.choose(ann.table.state.decision.options.find(o => o.choice === 'mulligan'))
    await wait(1)
  }
  const cards = hand()
  ann.table.keepHand()
  assert.deepEqual(ann.table.toBottom, { cards, need: 2, chosen: [], back: true })
  for (const id of [cards[0], cards[6], cards[0], cards[3]]) ann.table.toggleBottom(id)
  const { draws } = ann
  await ann.table.endMulligan()
  assert.deepEqual([ann.table.error, ann.table.toBottom, ann.draws], [null, null, draws + 1])
  assert.deepEqual(hand().slice(0, 5), [0, 1, 2, 4, 5].map(i => cards[i]))
  ann.table.concede()
  await until('the end', () => players.every(p => p.table.state.view.result))
  for (const p of players) p.table.close()
}

/** Ann doesn't want to be asked for her Altar Fanatics again, and the server doesn't know about that. */
async function hush(players) {
  const [ann, ben] = players
  await start(players, lists.altar)
  const asked = []
  while (asked.length < 12) {
    await wait(1)
    if (ben.table.myTurnToChoose) await ben.table.choose(easy(ben.table))
    const { table } = ann
    if (!table.myTurnToChoose) continue
    const { decision, view } = table.state
    const theirs = view.active !== view.viewer
    if (theirs && table.hushed.length) {
      assert.deepEqual([asked.length, table.hushed], [0, ['Altar Fanatic']])
      await table.hush()
      asked.push(view.turn)
    } else {
      if (asked.length) {
        assert(!theirs || kindOf(decision)[0] !== 'priority', 'asked for a card that the player does not want to be asked for')
        asked.push(view.turn)
      }
      await table.choose(decision.options.find(o => o.choice.play_land || o.choice.cast) ?? easy(table))
    }
    assert.equal(table.error, null)
  }
  // At least one whole turn of the other player went by.
  assert(asked.at(-1) > asked[0] + 2, asked)
  ann.table.concede()
  await until('the end', () => players.every(p => p.table.state.view.result))
  for (const p of players) p.table.close()
}

/** A best of three. Ann changes her deck after the first game, and nothing of that game counts in the next one. */
async function match(players) {
  const [ann, ben] = players
  await ann.online.request('options', { options: { best_of: 3 } })
  await start(players, '30 Mountain\n30 Cindermaw Berserker\n\nSideboard\n4 Rushing Raider')
  const isOn = game => until(`game ${game}`, () => players.every(p => p.table.match?.game === game && !p.table.between))
  const isBetween = () => until('the end of a game', () => players.every(p => p.table.between))
  await isOn(1)
  assert.deepEqual([ann.table.match.best_of, ann.table.match.wins], [3, [0, 0]])
  while (!ann.table.myTurnToChoose || kindOf(ann.table.state.decision)[0] !== 'priority' || ann.table.state.view.active !== 0) {
    for (const p of players) if (p.table.myTurnToChoose) await p.table.choose(easy(p.table))
    await wait(1)
  }
  await ann.table.skipTo('end')
  ann.table.concede()
  await isBetween()
  const { ending, between } = ann.table
  assert.deepEqual([ending.title, ending.next, ann.table.nextIsMine, ann.table.myTurnToChoose], ['Ben wins game 1', true, true, false])
  assert.equal(ending.players[0].words, `gave up in turn ${ann.table.turnNow}`)
  assert.deepEqual(between.deck, { main: [['Mountain', 30], ['Cindermaw Berserker', 30]], sideboard: [['Rushing Raider', 4]] })

  // A deck that is not allowed changes nothing, and says why.
  await ann.table.nextGame({ main: [['Mountain', 60]], sideboard: [] })
  assert(ann.table.error && ann.table.nextIsMine)
  await ann.table.nextGame({ main: [['Mountain', 30], ['Cindermaw Berserker', 26], ['Rushing Raider', 4]], sideboard: [['Cindermaw Berserker', 4]] })
  assert.equal(ann.table.error, null)
  await until('what Ben hears of it', () => ben.table.between.ready[0])
  assert(!ann.table.nextIsMine && ben.table.nextIsMine)
  assert.deepEqual(ben.table.between.deck, between.deck)
  // Somebody who comes back between two games still sees the end of the last one.
  if (program) {
    await ben.online.comeBack()
    await until('the way back', () => ben.table.online.connected && ben.table.nextIsMine)
  }
  await ben.table.nextGame()
  await isOn(2)
  for (const p of players) {
    assert.deepEqual([p.table.match.wins, p.table.outs.size, p.table.skip, p.table.ending], [[0, 1], 0, null, null])
    assert.deepEqual(p.table.log.filter(line => line.startsWith('--- Game')), ['--- Game 1 ---', '--- Game 2 ---'])
  }
  // Whoever lost chooses who begins.
  await ann.turn()
  assert.equal(kindOf(ann.table.state.decision)[0], 'first_turn')
  ben.table.concede()
  await isBetween()
  await Promise.all(players.map(p => p.table.nextGame()))
  await isOn(3)
  ben.table.concedeMatch()
  await until('the end of the match', () => players.every(p => p.table.match.result))
  assert.deepEqual([ann.table.ending.title, ann.table.ending.next, ann.table.standing], ['You win the match!', false, 'You won 2 to 1'])
  for (const p of players) p.table.close()
  await ann.online.request('options', { options: { best_of: 1 } })
}

/**
 * Two people draft with bots and play with these decks. Like the page, this uses only what OnlineDrafting has.
 * On a server, every seat is a stranger's, so the cards of a pack are never the same twice here.
 */
async function draft() {
  const players = [new Player('Ann'), new Player('Ben')]
  const [ann, ben] = players
  await ann.online.create('Ann', { format: 'open', seats: 2, pace_ms: 0 })
  if (!ann.online.can('draft') || !ann.online.welcome.sets?.length) return ann.online.close()
  // Node does not fetch files, so what lies next to the page is read here. The health of a server was asked before.
  globalThis.fetch = async url => ({ ok: true, text: () => readFile(url, 'utf8') })
  set = await packs.real.sets.fdn.load()
  engine.useCards(await packs.real.load())
  engine.useFormats(...await packs.real.formats())
  const cardOf = name => JSON.parse(engine.card(name))
  await ann.online.request('options', { options: { draft: { set: 'fdn', seats: 4 }, best_of: 3 } })
  await ben.online.join(ann.online.seat.room, 'Ben')
  const begin = async () => {
    if (program) for (const p of players) await p.online.request('ready', { ready: true })
    await ann.online.request('start')
    await until('the packs', () => players.every(p => p.online.room.phase === 'drafting' && p.online.draft?.pack))
  }
  await begin()
  for (const p of players) p.draft = new OnlineDrafting(p.online)
  const size = ann.draft.state.pack.length
  await ann.draft.pick(0)
  await assert.rejects(ben.draft.pick(99))
  // Ben hasn't picked yet, wherever the two sit around the table.
  await until('the news', () => ben.draft.state.seats[ann.draft.state.seat].cards === 1)
  const { packs: piled } = ben.draft.state.seats[ben.draft.state.seat]
  assert.equal(doing(ben.draft.state, { cards: 0, packs: piled }), `${piled} ${piled === 1 ? 'pack' : 'packs'} to pick from`)
  assert.equal(doing(ben.draft.state, { cards: 1, packs: 0 }), 'waits, 1 card')
  const person = async p => {
    for (;;) {
      await until('a pack', () => p.draft.state.pack || p.draft.state.stage !== 'picking')
      const { pack, pool, stage } = p.draft.state
      if (stage !== 'picking') return
      const card = pool.length % 5 ? await p.draft.advice : 0
      await p.draft.pick(card)
      // The page already has the card when the pick is done.
      assert.deepEqual(p.draft.state.pool.map(c => c.name), [...pool, pack[card]].map(c => c.name))
      if (pool.length === size + 3) await p.online.comeBack()
    }
  }
  await Promise.all(players.map(person))
  await until('the end of the draft', () => players.every(p => p.draft.state.stage === 'building'))
  for (const p of players) {
    const side = p.draft.building(cardOf)
    assert.equal(side.size('main'), 0)
    p.draft.take(side, await p.draft.suggestion)
    assert(addLands(side, cardOf))
    assert.equal(side.size('main'), 40)
    await assert.rejects(p.draft.play({ main: [['Forest', 39]] }), /40/)
    await p.draft.play(side.deck)
    assert.deepEqual(p.draft.building(cardOf).now.main, side.now.main)
    assert.equal(doing(p.draft.state, p.draft.state.seats[p.draft.state.seat]), 'ready')
  }
  await until('the decks', () => players.every(p => p.online.room.drafted && p.online.room.phase === 'lobby'))
  // Then they play a match with what they drafted, and everything else is the sideboard.
  if (program) for (const p of players) await p.online.request('ready', { ready: true })
  await ann.online.request('start')
  await until('the game', () => players.every(p => p.table?.state))
  for (let i = 0; i < 40; i++) for (const p of players) if (p.table.myTurnToChoose) await p.table.choose(easy(p.table))
  await ann.table.concede()
  await until('the end of the first game', () => players.every(p => p.table.between))
  const { main, sideboard } = ben.table.match.next.original
  const amount = list => list.reduce((n, [name, m]) => n + (ben.draft.state.free_cards.includes(name) ? 0 : m), 0)
  assert.equal(amount(main) + amount(sideboard), ben.draft.state.pool.filter(c => !ben.draft.state.free_cards.includes(c.name)).length)
  await ann.online.request('concede_match')
  await until('the end of the match', () => players.every(p => p.online.room.phase === 'over' && p.table.match.result))
  // Another draft, with new packs and without the old cards.
  await ann.online.draftAgain()
  await until('the lobby', () => players.every(p => !p.online.room.drafted))
  assert.equal(ann.online.draft, null)
  await begin()
  assert.equal(ben.online.draft.pool.length, 0)
  for (const p of players) { p.table.close(); p.online.close() }
  return 6 * size
}

/** An answer that does as little as possible. */
const easy = table => {
  const { options } = table.state.decision
  return options.find(o => ['pass', 'auto_pay', 'keep', 'done'].includes(o.choice)) ?? options[0]
}

/** The log as the whole game gives it. */
const story = async p => {
  const { update } = p.online
  const again = new Online(address)
  await again.resume({ address, room: p.online.seat.room, token: p.online.seat.token })
  for (let i = 0; i < 100 && !again.update; i++) await wait(10)
  const ends = ({ event: e, text }) => (e.type === 'player_lost' ? `Player ${e.player + 1} ${whyOut(e.reason)}` : text)
  const lines = again.update.events.map(ends).filter(Boolean).map(line => p.table.withNames(line, update.names))
  again.close()
  return lines
}

// How loud somebody speaks.
{
  const tone = (size, n = 2048) => Float32Array.from({ length: n }, (_, i) => size * Math.sin(i / 7))
  assert.equal(loudness(new Float32Array(2048)), 0)
  assert.equal(loudness([]), 0)
  assert.equal(loudness(tone(0.002)), 0)
  assert.equal(loudness(tone(1)), 1)
  const levels = [0.01, 0.03, 0.1, 0.25].map(s => loudness(tone(s)))
  assert(levels.every((l, i) => l > 0 && l < 1 && (!i || l > levels[i - 1])), levels)

  // Two seconds of silence, two of speaking with short pauses, two of silence, in steps of 40 milliseconds.
  const speech = new Speech()
  const told = []
  for (let now = 0; now < 6000; now += 40) {
    const speaks = now >= 2000 && now < 4000 && now % 400 < 280
    const level = speech.add(speaks ? tone(0.1) : tone(0.001), now)
    if (level !== null) told.push([now, level])
  }
  assert(told[0][0] >= 2000 && told[0][0] < 2100)
  assert.equal(told.filter(([, l]) => l === 0).length, 1)
  assert(told.at(-1)[0] < 4500 && told.at(-1)[1] === 0)
  assert(told.length >= 12 && told.length <= 18, `${told.length} levels in two seconds`)
  assert(told.slice(1).every(([at], i) => at - told[i][0] < 500))
}

{
  const view = { hand: [{ card: 3, id: 9 }], stack: [{ card: null }], x: { secret: 268435459 } }
  assert.deepEqual([...cardsIn({ view })], [3, 268435459])
  assert.deepEqual([...cardsIn({ view, after: [{ hand: [3, 4], next: [5], left: 2 }, { left: 1 }] })], [3, 4, 5, 268435459])
}

// The rope shows for the last 20 seconds of each decision, and for half of them if they are short. Then the reserve runs.
{
  const clock = { seat: 1, free_ms: 90_000, reserve_ms: [300_000, 200_000] }
  const limit = { free_s: 90, reserve_s: 300 }
  assert.equal(ropeOf(clock, limit, 69_000), null)
  assert.deepEqual(ropeOf(clock, limit, 80_000), { seat: 1, spare: false, left: 10_000, part: 0.5 })
  assert.deepEqual(ropeOf(clock, limit, 140_000), { seat: 1, spare: true, left: 150_000, part: 0.5 })
  assert.deepEqual(ropeOf(clock, limit, 500_000), { seat: 1, spare: true, left: 0, part: 0 })
  assert.equal(ropeOf({ ...clock, free_ms: 20_000 }, { free_s: 20, reserve_s: 0 }, 9_000), null)
  assert.equal(ropeOf({ ...clock, free_ms: 20_000 }, { free_s: 20, reserve_s: 0 }, 15_000).part, 0.5)
  assert.equal(ropeOf({ ...clock, reserve_ms: [0, 0] }, { free_s: 20, reserve_s: 0 }, 95_000).part, 0)
  // Nobody decides, or nobody has to hurry.
  for (const [c, l] of [[{ ...clock, seat: null }, limit], [undefined, limit], [clock, null], [clock, undefined]]) assert.equal(ropeOf(c, l, 100_000), null)
}

const server = program && spawn(program, ['--listen', address, '--no-data', '--requests', '5000'], { stdio: 'ignore' })
try {
  for (let i = 0; program && i < 100; i++) {
    if (await fetch(`http://${address}/health`).then(r => r.ok, () => false)) break
    await wait(100)
  }
  const players = [new Player('Ann'), new Player('Ben')]
  const [ann, ben] = players
  await ann.online.create('Ann', { format: 'open', seats: 2, pace_ms: 0 })
  await ben.online.join(ann.online.seat.room, 'Ben')
  const total = { attacks: 0, blocks: 0, skips: 0, back: 0, paid: 0, foreseen: 0, choices: 0 }
  for (const [stops, autoPay] of [['useful', true], ['possible', true], ['always', false]]) {
    for (const p of players) Object.assign(p.settings, { stops, autoPay })
    await start(players)
    let cuts = 0
    const did = await play(players, async (p, step) => {
      // A cable is cut in the middle of the game. The server does not like too many new connections.
      if (step !== 9) return false
      const socket = [...sockets].find(s => p.online.socket === s)
      cuts++
      if (program) socket.close()
      else socket.cut()
      await wait(1)
      return true
    })
    for (const key in total) total[key] += did[key]
    assert(cuts > 0)
    assert.deepEqual(ann.table.log, await story(ann))
    for (const p of players) {
      assert(p.table.state.view.result && !p.table.log.some(l => /Player \d/.test(l)))
      p.table.close()
    }
    assert.equal(ben.table.log.length, ann.table.log.length)
    // That was another connection, which took the seat.
    const { draws } = ann
    await ann.online.comeBack()
    await wait(20)
    assert.equal(ann.draws, draws)
  }
  // A server shuffles anew each time, and in some games there is no good moment to block.
  for (const key in total) assert(total[key] > ({ blocks: program ? -1 : 0, paid: ann.online.can('payment') ? 9 : -1, foreseen: ann.online.can('foresee_fight') ? 9 : -1 }[key] ?? 2), `${key}: ${total[key]}`)

  for (const p of players) Object.assign(p.settings, { stops: 'useful', autoPay: true })
  await scry(players)
  await hush(players)
  await mulligan(players)
  await match(players)

  // With full control, every step asks. Stops and skipping work as in a game alone.
  for (const p of players) Object.assign(p.settings, { stops: 'useful', autoPay: true })
  await start(players)
  while (kindOf(ann.table.state?.decision ?? { kind: '' })[0] !== 'priority') {
    for (const p of players) if (p.table.myTurnToChoose) await p.table.choose(p.table.state.decision.options[0])
    await wait(5)
  }
  const { turn } = ann.table.state.view
  ann.table.setFullControl(true)
  await ann.table.choose(ann.table.state.decision.options[0])
  await ann.turn()
  assert.equal(ann.table.skipOption, undefined)
  ann.table.setFullControl(false)
  ann.settings.stopAt = { mine: ['end'], theirs: ['upkeep'] }
  ann.table.run()
  await ann.table.choose(ann.table.state.decision.options[0])
  while (ann.table.state.view.turn === turn && await Promise.race([ann.turn(), ben.turn()])) {
    if (ann.table.myTurnToChoose) {
      if (ann.table.state.view.step === 'end' && ann.table.state.view.active === 0) break
      await (ann.table.skipOption ? ann.table.skipTo() : ann.table.choose(ann.table.state.decision.options.at(-1)))
    } else await ben.table.choose(ben.table.state.decision.options[0])
  }
  // The player ends their own turn, also when there is nothing to use, unless they skip the rest of it.
  ann.settings.stopAt = { mine: [], theirs: [] }
  ann.settings.endTurn = true
  ann.table.run()
  // She skips every second turn of hers, whoever began: 1, 5, 9 or 4, 8, 12.
  const asked = {}
  const skips = new Set()
  while (Object.keys(asked).length < 7 && await Promise.race([ann.turn(), ben.turn()])) {
    if (ann.table.myTurnToChoose) {
      const { view, decision } = ann.table.state
      const mine = view.active === 0 && kindOf(decision)[0] === 'priority' && !view.stack.length
      if (mine && view.step === 'postcombat_main') asked[view.turn] = 'asked'
      if (mine && view.turn % 4 < 2 && ann.table.skipOption && view.step !== 'postcombat_main') {
        asked[view.turn] = 'skipped'
        skips.add(view.turn)
        await ann.table.skipTo()
      } else await ann.table.choose(easy(ann.table))
    } else await ben.table.choose(easy(ben.table))
  }
  const own = Object.keys(asked).map(Number)
  assert.deepEqual(own, own.map((_, i) => own[0] + 2 * i))
  // In a few turns there is nothing to do before the end, so Ann has no moment to skip from.
  for (const n of own) assert.equal(asked[n], skips.has(n) ? 'skipped' : 'asked', `turn ${n}`)
  assert(skips.size, 'no turn was skipped')
  ann.table.concede()
  await until('the end', () => ben.table.state.view.result)
  // Ben won, Ann is the first player.
  assert.equal(ben.table.state.view.result.won, 1)
  // Then Ann turns up two cards, which Ben sees only once she shows her hand. Older servers don't know this.
  if (ann.online.can('after')) {
    await ann.table.nextCard(0)
    await ann.table.nextCard(0)
    await until('two cards', () => ann.table.after[0].next.length === 2)
    const { hand_size: size } = ben.table.state.view.players[0]
    assert.deepEqual([ben.table.after[0].next, ben.table.after[0].hand, ben.table.after[0].mine], [[], null, false])
    await ann.table.showHand(0)
    await until('the hand', () => ben.table.after[0].shown)
    assert.deepEqual([ben.table.after[0].next, ben.table.after[0].hand.length], [ann.table.after[0].next, size])
    for (const n of [...ben.table.after[0].hand, ...ben.table.after[0].next]) assert(definitionOf(n, c => ben.known.get(c)).name)
    assert(ben.table.log.at(-1) === 'Ann shows their hand')
    // Only Ann decides about hers.
    await ben.table.showHand(0)
  } else assert.equal(ann.table.after, null)
  if (ann.online.can('emote')) {
    const seen = []
    for (const { online } of players) online.on('emoted', m => seen.push([online.room.you, m.seat, m.emote]))
    await ben.online.emote('good_game')
    await until('the emote', () => seen.length === 2)
    assert.deepEqual(seen.sort(), [[0, 1, 'good_game'], [1, 1, 'good_game']])
  }
  for (const p of players) { p.table.close(); p.online.close() }
  const picks = await draft()
  console.log(`ok: ${total.choices} choices and ${picks ?? 'no'} picks on ${program ? 'the server' : 'the stand-in'}`)
} finally {
  server?.kill('SIGKILL')
}
process.exit()
