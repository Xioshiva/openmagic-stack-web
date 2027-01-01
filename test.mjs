// Plays whole games through game.js, without a page:
// engine/crates/wasm/build.sh web && node test.mjs
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import init, * as engine from './engine/crates/wasm/pkg/rules_wasm.js'
import { adviceFor, wordsFor } from './deck-import.js'
import { formatInWords, readList, readyDecks, withCards } from './decks.js'
import { autoChoice, choiceOf, fighters, kindOf, steps, Table } from './game.js'
import { packs } from './packs/index.js'

await init({ module_or_path: await readFile(new URL('./engine/crates/wasm/pkg/rules_wasm_bg.wasm', import.meta.url)) })

let asked = 0
let attacks = 0
const seen = new Set()
async function playGame(setup, settings) {
  const table = new Table(engine, setup, { delay: 0, ...settings }, () => {})
  await table.run()
  for (let step = 0; !table.state.view.result; step++) {
    assert(step < 20000, 'the game does not end')
    if (table.state.view.players[0].lost) break
    assert(table.myTurnToChoose)
    const { options } = table.state.decision
    seen.add(kindOf(table.state.decision)[0])
    for (const o of options) {
      const [name, value] = choiceOf(o)
      seen.add(name)
      if (name !== 'cast' && name !== 'cast_as') continue
      const { object, way } = name === 'cast' ? { object: value, way: 0 } : value
      const { price } = table.state.view.casting.find(c => c.object === object && c.way === way)
      seen.add(price)
    }
    if (table.state.can_take_back && step % 5 === 0) await table.takeBack()
    else if (table.attacks.length && step % 3) {
      const attacked = () => table.log.filter(l => l.includes(' attacks ')).length
      const [before, more] = [attacked(), table.attacks.length + fighters(table.state.view, 0).length]
      await table.attackWithAll()
      assert(attacked() >= before + more)
      attacks++
    }
    else if (step % 97 === 96) await table.skipTo(step % 2 ? undefined : steps[step % steps.length])
    else await table.choose(options.find(o => o.choice.play_land) ?? options[(step * 7) % options.length])
    assert.equal(table.error, null)
    asked++
  }
  assert(table.log.some(l => l.includes('Ann')) && !table.log.some(l => /Player \d/.test(l)))
}

// Node does not fetch files, so a pack that lies next to the page is read here.
globalThis.fetch = async url => ({ ok: true, text: () => readFile(url, 'utf8') })

// Lists and links from other websites.
const read = list => readList(packs.real, list, 'sixty_card')
const elsewhere = await read("1x Krenko, Mob Boss (ddn) 24 [Commander{top}]\n1x Lim-Dul's Vault (ALL) 107 *F* [Ramp]\n2 Forest\n1 Nothing Like This\nSideboard\n1 Fire/Ice")
assert.equal(wordsFor(elsewhere), '5 cards and 1 in the sideboard, led by Krenko, Mob Boss. Not known here: Nothing Like This.')
assert.deepEqual(JSON.parse(engine.parseDeck(elsewhere.list)), elsewhere.deck)
assert.equal(wordsFor(await read('1 Forest')), '1 card.')
for (const list of ['', '4 Shock', '4 Shock\n20 Mountain', 'Mr. Foxglove']) assert.equal(adviceFor(list), null)
assert.match(adviceFor('https://www.mtgtop8.com/event?e=1&d=2&f=EDH'), /On MTGTop8/)
assert.match(adviceFor('example.com/deck/1'), /Copy the list/)

// A list in a format with commanders: which of its cards can lead it.
const goblins = '1 Goblin Guide\n1 Krenko, Mob Boss\n1 Lightning Bolt\n1 Kiki-Jiki, Mirror Breaker\n30 Mountain'
const { ways } = await readList(packs.real, goblins, 'commander')
assert.deepEqual(ways.map(w => w.name).sort(), ['Kiki-Jiki, Mirror Breaker', 'Krenko, Mob Boss'])
assert.match(ways.find(w => w.name === 'Krenko, Mob Boss').list, /^Commander\n1 Krenko, Mob Boss\n\nDeck\n(?![^]*Krenko)/)
assert.deepEqual((await read(goblins)).ways, [])

for (const [id, pack] of Object.entries(packs)) {
  const formats = await withCards(pack, () => JSON.parse(engine.formats()))
  // Each format with its decks, and their rules checked again by the game.
  for (const format of formats) {
    const ready = await readyDecks(pack, format.id)
    assert(ready.length >= 2, `${id}: ${format.id} has ${ready.length} decks`)
    assert.match(formatInWords(format), /\d life.*, \d to \d players$/)
    const parsed = ready.map(({ name, list }) => {
      const deck = engine.parseDeck(list)
      assert.deepEqual(JSON.parse(engine.checkDeck(format.id, deck)), [], `${id}: ${name}`)
      return JSON.parse(deck)
    })
    const game = (i, stops, seed = 7 + i) => {
      const seats = [{ name: 'Ann', deck: parsed[i] }, { name: 'Bot', deck: parsed[(i + 1) % parsed.length], bot: 'rules' }]
      return playGame({ format: format.id, seed, seats }, { stops, autoPay: i % 2 === 0 })
    }
    if (format.id !== 'sixty_card') await game(0, 'useful')
    else for (const stops of ['useful', 'possible', 'always']) for (const i of parsed.keys()) if (i < 5) await game(i, stops)
  }
  const [deck, theirs] = (await readyDecks(pack, 'sixty_card')).map(d => JSON.parse(engine.parseDeck(d.list)))
  const bots = ['Bot 1', 'Bot 2', 'Bot 3'].map(name => ({ name, deck: theirs, bot: 'rules' }))
  await playGame({ format: 'open', seed: 3, seats: [{ name: 'Ann', deck }, ...bots] }, { stops: 'useful', autoPay: true })
}
assert.equal((await readyDecks(packs.real, 'sixty_card'))[0].name, packs.real.easy[0])
// The cards of one pack with the formats of another, as on a server that has both: none of them is allowed in Modern.
assert.equal((await readyDecks(packs.starter, 'modern', packs.real)).length, 0)
assert.notEqual((await readyDecks(packs.starter, 'sixty_card', packs.real)).length, 0)

// Cards with several faces, and other ways to pay for a card.
const creature = (name, power, toughness, more) => ({ name, types: ['creature'], power, toughness, ...more })
const gain = amount => ({ effects: [{ gain_life: { amount } }] })
const sorcery = (name, cost, more) => ({ name, cost, types: ['sorcery'], spell: gain(2), ...more })
const land = name => ({ name, types: ['land'], abilities: [{ activated: { cost: ['tap'], do: { effects: [{ add_mana: { mana: ['{G}'] } }] } } }] })
const cards = [
  { ...land('Forest'), supertypes: ['basic'], subtypes: ['Forest'] },
  creature('Night Child', 2, 2, {
    cost: '{1}{G}', layout: 'transform', faces: [creature('Night Beast', 5, 4, { colors: ['G'] })],
    abilities: [{ activated: { cost: [{ mana: '{2}' }], do: { effects: [{ transform: 'this' }] } } }],
  }),
  sorcery('River Song', '{1}{G}', { layout: 'modal', faces: [land('River Bank')] }),
  creature('Trail Giant', 4, 3, { cost: '{2}{G}', layout: 'adventure', faces: [sorcery('Long Trail', '{G}', { subtypes: ['Adventure'] })] }),
  { name: 'Sun // Rain', layout: 'split', faces: [sorcery('Sun', '{G}'), sorcery('Rain', '{2}{G}')] },
  sorcery('Old Tale', '{G}', { flashback: [{ mana: '{2}{G}' }, { pay_life: 1 }] }),
  creature('Brief Guest', 3, 3, { cost: '{3}{G}', ways: [{ name: 'evoke', cost: '{G}' }] }),
  sorcery('Rich Feast', '{G}', { kicker: '{2}' }),
  sorcery('Hard Bargain', '{G}', { additional_costs: [{ one_of: [{ pay_life: 2 }, { discard: { count: 1 } }] }] }),
]
engine.useCards(JSON.stringify(cards))
const deck = { main: cards.map(({ name }) => [name, name === 'Forest' ? 20 : 5]) }
for (const seed of [1, 2, 3, 4]) {
  await playGame({ format: 'open', seed, seats: [{ name: 'Ann', deck }, { name: 'Bot', deck, bot: 'rules' }] }, { stops: 'useful', autoPay: true })
}
for (const thing of ['cast_as', 'play_land_as', 'pay_extra', 'choose_cost', '{2}{G}, pay 1 life']) assert(seen.has(thing), thing)

// Skipping a turn still stops for spells of the opponent that can be answered.
const state = (step, ...stack) => ({
  seat: 0,
  view: { turn: 3, active: 0, step, stack },
  decision: { kind: 'priority', options: [{ index: 0, choice: 'pass' }, { index: 1, choice: { cast: 9 } }] },
})
const settings = { stops: 'useful', autoPay: true }
assert.equal(autoChoice(state('end', { controller: 1 }), settings, { turn: 3 }), undefined)
assert.equal(autoChoice(state('end', { controller: 0 }), settings, { turn: 3 }).choice, 'pass')
// Going on to a step passes until it is there, and then asks.
const upkeep = { turn: 3, step: 'upkeep' }
assert.equal(autoChoice(state('untap'), settings, upkeep).choice, 'pass')
assert.equal(autoChoice(state('upkeep'), settings, upkeep), undefined)
assert.equal(autoChoice(state('draw'), settings, upkeep).choice, 'pass')
assert.equal(autoChoice(state('precombat_main'), settings, upkeep), undefined)

// Stops ask on an empty stack, in the turns that they are for, also on the way to somewhere else.
const stopAt = { mine: ['upkeep', 'declare_attackers'], theirs: ['draw'] }
const nextTurn = { turn: 3 }
const theirTurn = (...args) => { const s = state(...args); return { ...s, view: { ...s.view, active: 1 } } }
for (const skip of [null, nextTurn]) {
  assert.equal(autoChoice(state('upkeep'), { ...settings, stopAt }, skip), undefined)
  assert.equal(autoChoice(state('draw'), { ...settings, stopAt }, skip).choice, 'pass')
  assert.equal(autoChoice(theirTurn('draw'), { ...settings, stopAt }, skip), undefined)
  assert.equal(autoChoice(theirTurn('upkeep'), { ...settings, stopAt }, skip).choice, 'pass')
  assert.equal(autoChoice(state('upkeep', { controller: 0 }), { ...settings, stopAt }, skip).choice, 'pass')
}
const attack = { ...state('declare_attackers'), decision: { kind: 'declare_attackers', options: [{ index: 0, choice: 'done' }, { index: 1, choice: { attack: {} } }] } }
assert.equal(autoChoice(attack, settings, nextTurn).choice, 'done')
assert.equal(autoChoice(attack, { ...settings, stopAt }, nextTurn), undefined)
// Full control asks everything but how to pay.
const only = choice => ({ ...state('untap'), decision: { kind: choice === 'auto_pay' ? { pay_mana: {} } : 'declare_blockers', options: [{ index: 0, choice }] } })
assert.equal(autoChoice(only('done'), settings).choice, 'done')
assert.equal(autoChoice(only('done'), { ...settings, fullControl: true }), undefined)
assert.equal(autoChoice(state('draw', { controller: 0 }), { ...settings, fullControl: true }, nextTurn), undefined)
assert.equal(autoChoice(only('auto_pay'), { ...settings, fullControl: true }).choice, 'auto_pay')

// Cards that an effect shows are a question with one answer. The player has to see them, also while skipping.
{
  const shown = { ...state('precombat_main'), decision: { kind: { look: { source: 9 } }, options: [{ index: 0, choice: 'done' }] } }
  for (const skip of [null, nextTurn]) assert.equal(autoChoice(shown, settings, skip), undefined)
  const glance = {
    name: 'Quick Glance', cost: '{G}', types: ['sorcery'],
    spell: { effects: [{ look_at: { cards_in: { zone: 'hand', who: { target: 0 } } } }], targets: [{ what: { player: 'opponent' } }] },
  }
  engine.useCards(JSON.stringify([cards[0], glance]))
  const deck = { main: [['Forest', 30], ['Quick Glance', 30]] }
  const table = new Table(engine, { format: 'open', seed: 2, seats: [{ name: 'Ann', deck }, { name: 'Ben', deck, bot: 'rules' }] }, { delay: 0, ...settings }, () => {})
  await table.run()
  const kind = () => kindOf(table.state.decision)[0]
  for (let i = 0; kind() !== 'look' && i < 50; i++) {
    const { options } = table.state.decision
    await table.choose(['play_land', 'cast', 'target'].map(name => options.find(o => choiceOf(o)[0] === name)).find(Boolean) ?? options[0])
  }
  assert.equal(kind(), 'look')
  const { looking_at: cardsSeen, players } = table.state.view
  assert.equal(cardsSeen.length, players[1].hand_size)
  assert(cardsSeen.length && cardsSeen.every(c => c.owner === 1 && c.zone === 'hand'))
  await table.choose(table.state.decision.options[0])
  assert.notEqual(kind(), 'look')
}

// Cards that go into a library: one answer says the order of all, and what goes to the bottom or the graveyard.
{
  const spell = (name, ...effects) => ({ name, cost: '{0}', types: ['sorcery'], spell: { effects: [{ scry: 99 }, ...effects, { scry: 99 }] } })
  const back = more => [{ look_at: { top_cards: { count: 4 } } }, { put_on_library: { what: 'last', ...more } }]
  const spells = [
    [spell('Scry Four', { scry: 4 }), 'bottom'], [spell('Surveil Four', { surveil: 4 }), 'graveyard'],
    [spell('Put Back', ...back()), null], [spell('Put Below', ...back({ bottom: true })), null],
  ]
  engine.useCards(JSON.stringify([cards[0], ...spells.map(([card]) => card)]))
  const ways = [[[], [0, 1, 2, 3]], [[2, 0, 3, 1], []], [[3, 1], [2, 0]], [[1], [3, 0, 2]], [[0, 1, 2, 3], []]]
  for (const [{ name }, place] of spells) {
    const deck = { main: [['Forest', 30], [name, 30]] }
    const table = new Table(engine, { format: 'open', seed: 2, seats: [{ name: 'Ann', deck }, { name: 'Ben', deck, bot: 'rules' }] }, { delay: 0, ...settings }, () => {})
    await table.run()
    /** Goes on until the spell asks. */
    const cast = async () => {
      for (let i = 0; !table.toOrder; i++) {
        assert(i < 300, name)
        const { options } = table.state.decision
        await table.choose(options.find(o => o.choice.cast) ?? options.find(o => ['pass', 'done', 'keep'].includes(o.choice)) ?? options[0])
      }
    }
    const nameNow = id => table.state.view.looking_at.find(c => c.id === id).now.name
    let times = 0
    for (let i = 0; times < 2 * ways.length; i++) {
      assert(i < 40, name)
      await cast()
      const before = table.toOrder.cards
      const names = new Map(before.map(id => [id, nameNow(id)]))
      assert.equal(before.length, table.state.view.players[0].library_size)
      await table.putBack(before)
      // Nobody is asked for the order of equal cards.
      if (kindOf(table.state.decision)[0] === 'look') await table.choose(table.state.decision.options[0])
      if (table.toOrder.cards.length !== 4) {
        await table.putBack(table.toOrder.cards)
        continue
      }
      const { cards, away } = table.toOrder
      assert.equal(away, place)
      assert.deepEqual(cards, before.slice(0, 4))
      const [stay, go] = (place ? ways : [[[3, 1, 0, 2], []], [[0, 1, 2, 3], []]])[times++ % (place ? 5 : 2)].map(list => list.map(n => cards[n]))
      // This answers the one question, and not the next one of the same kind.
      await table.putBack(stay, go)
      assert.equal(table.error, null)
      const rest = before.slice(4)
      const after = { bottom: [...stay, ...rest, ...go], graveyard: [...stay, ...rest] }[place] ?? (name === 'Put Back' ? [...stay, ...rest] : [...rest, ...stay])
      const now = table.toOrder.cards
      if (place) assert.deepEqual(now, after, `${name}: ${stay} / ${go}`)
      // Here they count as new cards afterwards.
      else assert.deepEqual(now.map(nameNow), after.map(id => names.get(id)), `${name}: ${stay}`)
      await table.putBack(now)
      assert.notEqual(table.state.decision.kind, 'to_bottom')
    }
  }
}

// The same in whole games. Ann never casts anything, so all questions come from the settings.
{
  engine.useCards()
  const deck = JSON.parse(engine.parseDeck('30 Forest\n30 Timber Bear'))
  const setup = { format: 'open', seed: 5, seats: [{ name: 'Ann', deck }, { name: 'Ben', deck, bot: 'rules' }] }
  /** The steps in which Ann was asked to act, by turn, for the turns that went to their end. */
  const watch = async (settings, go) => {
    const table = new Table(engine, setup, { delay: 0, stops: 'useful', autoPay: true, ...settings }, () => {})
    await table.run()
    const turns = []
    while (!table.state.view.result) {
      const { view, decision } = table.state
      if (kindOf(decision)[0] === 'priority' && !view.stack.length) (turns[view.turn] ??= { mine: view.active === 0, steps: new Set() }).steps.add(view.step)
      await go(table, decision.options.find(o => ['pass', 'done', 'keep'].includes(o.choice)) ?? decision.options[0])
      assert.equal(table.error, null)
    }
    return turns.slice(1, -1)
  }
  const pass = (table, option) => table.choose(option)
  const hurry = (table, option) => (option.choice === 'pass' ? table.skipTo() : table.choose(option))
  const all = { mine: ['upkeep', 'end'], theirs: ['upkeep', 'begin_combat', 'end'] }
  for (const go of [pass, hurry]) {
    const turns = await watch({ stopAt: all }, go)
    assert(turns.length > 5)
    for (const { mine, steps } of turns) for (const step of all[mine ? 'mine' : 'theirs']) assert(steps.has(step), step)
  }
  // Without stops nobody is asked there, and skipping passes everything else.
  for (const turn of await watch({}, hurry)) assert(!turn?.steps.has('upkeep') && !turn?.steps.has('begin_combat'))
  // Full control asks in every step that comes, and does not skip.
  const turns = await watch({ fullControl: true }, pass)
  for (const { steps: seen } of turns) for (const step of ['upkeep', 'precombat_main', 'begin_combat', 'end_combat', 'postcombat_main', 'end']) assert(seen.has(step), step)
  const table = new Table(engine, setup, { delay: 0, stops: 'useful' }, () => {})
  await table.run()
  while (table.state.view.step !== 'precombat_main') await table.choose(table.state.decision.options[0])
  table.skip = { turn: table.state.view.turn }
  const { revision } = table.state
  table.setFullControl(true)
  await table.skipTo()
  assert.deepEqual([table.skip, table.state.revision], [null, revision])
}

// Whoever attacks or blocks on the way to a later step stays in that combat.
{
  const deck = JSON.parse(engine.parseDeck('24 Forest\n36 Timber Bear'))
  const setup = { format: 'open', seed: 5, seats: [{ name: 'Ann', deck }, { name: 'Ben', deck, bot: 'rules' }] }
  const settings = { delay: 0, stops: 'useful', autoPay: true, stopAt: { mine: ['precombat_main', 'declare_attackers'], theirs: ['upkeep'] } }
  const count = { attack: 0, all: 0, block: 0, none: 0 }
  let combats = 0
  const table = new Table(engine, setup, settings, () => {})
  await table.run()
  for (let i = 0; !table.state.view.result && i < 2000; i++) {
    const { view, decision } = table.state
    const { options } = decision
    const [kind] = kindOf(decision)
    const did = name => options.find(o => choiceOf(o)[0] === name)
    const skipping = table.skip?.turn === view.turn
    if (kind === 'declare_attackers' && did('attack') && !fighters(view, 0).length) {
      const way = ['attack', 'all', 'none'][combats++ % 3]
      if (way === 'attack') await table.choose(did('attack'))
      else if (way === 'all') await table.attackWithAll()
      else await table.skipTo('end')
      if (skipping) count[way]++
      if (way === 'none') assert(table.state.view.turn > view.turn || !fighters(table.state.view, 0).length)
      else assert.equal(table.skip, null, way)
    } else if (did('block') && skipping) {
      await table.choose(did('block'))
      count.block++
      assert.equal(table.skip, null, 'block')
    } else if (kind === 'priority' && !did('play_land') && !did('cast')) await table.skipTo()
    else await table.choose(did('play_land') ?? did('cast') ?? did('done') ?? did('pass') ?? options[0])
    assert.equal(table.error, null)
  }
  for (const [way, n] of Object.entries(count)) assert(n, way)
}

// Players from outside the engine. Whatever they do, the game goes on.
{
  engine.useCards()
  const deck = JSON.parse(engine.parseDeck('30 Forest\n30 Timber Bear'))
  const setup = { format: 'open', seed: 1, seats: ['Ann', 'Ben'].map(name => ({ name, deck, bot: 'rules' })) }
  const late = update => new Promise(done => setTimeout(done, 1, { option: update.decision.options.length - 1, why: 'I like it' }))
  const answers = {
    late, bad: async () => ({ option: 9999 }), worse: async () => ({ option: -1 }), nothing: async () => null,
    throws: () => { throw new Error('no idea') }, fails: async () => ({ option: null, problem: 'Too hard.' }),
  }
  const game = async (choose, settings = {}) => {
    const table = new Table(engine, setup, { delay: 0, ...settings }, () => {}, { 1: { choose } })
    await table.run()
    assert(table.state.view.result)
    assert.equal(table.thinking, null)
    return table
  }
  const logs = {}
  for (const [name, choose] of Object.entries(answers)) logs[name] = (await game(choose)).log
  assert(logs.throws.some(l => l.startsWith('Ben did not decide, so the rules bot does. no idea')))
  assert(logs.fails.some(l => l.includes('Too hard.')))
  assert(!logs.late.some(l => l.includes('I like it')))
  assert((await game(late, { reasons: true })).log.includes('Ben thinks: I like it'))

  // The page says who it waits for, and leaving does not wait for the answer.
  let answer
  let stopped = false
  let drawn = () => {}
  const guest = { choose: () => new Promise(done => { answer = done }), close: () => { stopped = true } }
  const table = new Table(engine, setup, { delay: 0 }, t => { if (t.thinking === 1) drawn() }, { 1: guest })
  const slow = new Promise(done => { drawn = done })
  const end = table.run()
  await slow
  const before = table.game.record()
  table.close()
  answer({ option: 0 })
  await end
  assert(stopped)
  assert.equal(table.game.record(), before)

  // After leaving at once, the page is not drawn again.
  let draws = 0
  const slowly = { choose: () => { quiet.close(); draws = 0; return new Promise(done => setTimeout(done, 300)) } }
  const quiet = new Table(engine, setup, { delay: 0 }, () => { draws++ }, { 1: slowly })
  await quiet.run()
  assert.equal(draws, 0)
}

assert(attacks > 10)
console.log(`ok: ${asked} choices`)
