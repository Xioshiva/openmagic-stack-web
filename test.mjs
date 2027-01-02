// Plays whole games through game.js, without a page:
// engine/crates/wasm/build.sh web && node test.mjs
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import init, * as engine from './engine/crates/wasm/pkg/rules_wasm.js'
import { queryOf } from './card-search.js'
import { adviceFor, wordsFor } from './deck-import.js'
import { addLands, curve, Drafting, symbolsIn } from './draft.js'
import { cardsIn, formatInWords, leadersOf, readList, readyDecks, withCard, withCards } from './decks.js'
import { autoChoice, choiceOf, defaults, definitionOf, fighters, kindOf, modesIn, objectOf, onwards, placeOf, shift, steps, Table } from './game.js'
import { foretold } from './foresight.js'
import { few, gained, lost } from './gained.js'
import { goodStart, Guide } from './guide.js'
import { addresses, symbolKey } from './mana.js'
import { News } from './news.js'
import { packs } from './packs/index.js'
import { isToken, tokenQuery } from './pictures.js'
import { dropSeat, keepSeat, keptSeats } from './seats.js'
import { Sideboarding } from './sideboard.js'
import { soundOf } from './sounds.js'
import { insteadOf, printedColor, View } from './view.js'

await init({ module_or_path: await readFile(new URL('./engine/crates/wasm/pkg/rules_wasm_bg.wasm', import.meta.url)) })

let asked = 0
const fought = { attack: 0, block: 0 }
const hits = []
/** What the list at the beginning of a turn said. */
const told = []
const seen = new Set()

const json = x => JSON.stringify(x)
/** Who fights whom, as [attacker, defender or null, blocker or null]. */
const pairs = combat => combat.flatMap(a => [[a.attacker, a.defender, null], ...a.blockers.map(b => [a.attacker, null, b])]).map(json)

/** Plans a fight, changes its mind, and begins it. The engine hears of it only then. */
async function planFight(table, step) {
  const { options, kind } = table.state.decision
  const { revision, view } = table.state
  const ways = options.filter(o => o.choice !== 'done')
  const known = pairs(view.combat)
  if (step % 4 === 1 && table.attacks.length) table.pickAll()
  else for (const [i, o] of ways.entries()) if ((i + step) % 3) table.toggleFight(o)
  for (const o of table.planned.filter((_, i) => (i + step) % 5 === 0)) {
    table.toggleFight(o)
    assert(!table.planned.includes(o))
  }
  if (!table.canFight) table.toggleFight(ways[0])
  const plan = pairs(table.combat)
  assert.equal(plan.length, known.length + table.planned.length)
  assert(known.every(p => plan.includes(p)))
  assert.equal(table.state.revision, revision)
  if (table.planned.length) assert.equal(table.skipOption, undefined)
  // What the engine has heard before anybody does anything else.
  let after
  table.run = () => {
    after = table.state
    delete table.run
    return table.run()
  }
  const { length } = table.log
  await table.fight()
  delete table.run
  if (after?.decision?.kind === kind) return assert(table.error, 'nobody says why the fight did not begin')
  assert.equal(table.error, null)
  assert.equal(table.planned.length, 0)
  const real = pairs(after.view.combat)
  if (!table.log.slice(length).some(l => l.includes(' could not '))) assert.deepEqual([...real].sort(), [...plan].sort())
  if (plan.length > known.length) fought[kind === 'declare_attackers' ? 'attack' : 'block']++
}

const sum = numbers => [...numbers].reduce((a, b) => a + b, 0)
/** How often damage was shared out as most do, and in another way. */
const shared = { usual: 0, changed: 0 }

/** Shares out damage, sometimes after moving it about. Then it is dealt like that. */
async function shareDamage(table, step) {
  const asked = table.toShare
  const { from, total, to, usual } = asked
  // The engine puts first what most would do.
  assert.equal(usual.get(placeOf(kindOf(table.state.decision)[1].to)), table.state.decision.options[0].choice.number)
  let shares = usual
  for (let i = 0; i < step % 7; i++) {
    shares = shift(asked, shares, to[(step + i) % to.length], (step + i) % 3 ? 1 : -1) ?? shares
    assert.equal(sum(shares.values()), total)
    assert([...shares.values()].every(n => n >= 0))
  }
  const dealt = new Map(to.map(place => [place, 0]))
  const hear = table.hear
  table.hear = (events, ...more) => {
    for (const { event: e } of events) if (e.type === 'damage' && e.combat && e.source === from) dealt.set(placeOf(e.to), e.amount)
    return hear.call(table, events, ...more)
  }
  // Only until this damage is dealt: the next question can be about another creature.
  for (let first = true; first || (table.toShare && !sum(dealt.values())); first = false) await table.share(first ? shares : table.toShare.usual)
  delete table.hear
  if (sum(dealt.values())) assert.deepEqual(dealt, new Map(to.map(place => [place, shares.get(place)])))
  shared[shares === usual ? 'usual' : 'changed']++
}

/** Notes what the player was told, and that they hear of what they lose in the turns of others. */
function listener() {
  let last = null
  return table => {
    const { view } = table.state
    const { turn, active, players: [{ life }] } = view
    if (last && life < last.life && turn !== last.turn && active !== 0 && !view.result && !view.players[0].lost) {
      assert(table.hit, `turn ${turn}: ${last.life} to ${life} without a word`)
    }
    last = { life, turn }
    if (!table.hit) return
    assert(!table.myTurnToChoose)
    assert.match(table.hit, /(^You lose|: you lose) .+\.$/)
    hits.push(table.hit)
    table.goOn()
  }
}

async function playGame(setup, settings) {
  const table = new Table(engine, setup, { delay: 0, ...settings }, settings.hits ? listener() : () => {})
  await table.run()
  for (let step = 0; !table.state.view.result; step++) {
    assert(step < 20000, 'the game does not end')
    if (table.state.view.players[0].lost) break
    assert(table.myTurnToChoose)
    const { options } = table.state.decision
    if (table.state.view.active === 0) told.push(...table.news.lines())
    seen.add(kindOf(table.state.decision)[0])
    for (const o of options) {
      const [name, value] = choiceOf(o)
      seen.add(name)
      if (name !== 'cast' && name !== 'cast_as') continue
      const { object, way } = name === 'cast' ? { object: value, way: 0 } : value
      const { price } = table.state.view.casting.find(c => c.object === object && c.way === way)
      seen.add(price)
    }
    if (table.toShare) await shareDamage(table, step)
    else if (table.state.can_take_back && step % 5 === 0) await table.takeBack()
    else if (table.fightAsked && step % 4) {
      await planFight(table, step)
      table.error = null
    }
    else if (step % 97 === 96) await table.skipTo(step % 2 ? undefined : steps[step % steps.length])
    else await table.choose(options.find(o => o.choice.play_land) ?? options[(step * 7) % options.length])
    assert.equal(table.error, null)
    asked++
  }
  assert(table.log.some(l => l.includes('Ann')) && !table.log.some(l => /Player \d/.test(l)))
  const { title, why, players } = table.ending
  assert.match(title, /^(You win!|You are out of the game|Nobody wins|Bot( \d)? wins)$/)
  assert.match(why, /^(.+ in turn \d+\. ?)+(The others play on\.)?$/)
  assert.equal(players.filter(p => !p.lost).length, table.state.view.result ? 1 : players.length - table.outs.size)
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
      return playGame({ format: format.id, seed, seats }, { stops, autoPay: i % 2 === 0, hits: i % 2 === 0 })
    }
    if (format.id !== 'sixty_card') await game(0, 'useful')
    else for (const stops of ['useful', 'possible', 'always']) for (const i of parsed.keys()) if (i < 5) await game(i, stops)
  }
  const [deck, theirs] = (await readyDecks(pack, 'sixty_card')).map(d => JSON.parse(engine.parseDeck(d.list)))
  const bots = ['Bot 1', 'Bot 2', 'Bot 3'].map(name => ({ name, deck: theirs, bot: 'rules' }))
  await playGame({ format: 'open', seed: 3, seats: [{ name: 'Ann', deck }, ...bots] }, { stops: 'useful', autoPay: true, hits: true })
}
for (const words of [/ attacked you with /, / cast .*; attacked /, /^You lost \d+ life/, / used /]) assert(told.some(l => words.test(l)), words)
assert.equal((await readyDecks(packs.real, 'sixty_card'))[0].name, packs.real.easy[0])
// The card search, and cards that it puts into a list.
{
  const plain = 'Commander\n1 Krenko, Mob Boss\n\nDeck\n30 Mountain\n1 Shock\n\nSideboard\n1 Shock\n'
  assert.deepEqual(leadersOf(plain), ['Krenko, Mob Boss'])
  assert.equal(cardsIn(plain, 'Shock'), 2)
  assert.equal(withCard(plain, 'Shock', 3), plain.replace('1 Shock', '4 Shock'))
  assert.equal(withCard(plain, 'Opt', 1), plain.replace('1 Shock\n', '1 Shock\n1 Opt\n'))
  // Those of the sideboard go by themselves.
  const fewer = withCard(plain, 'Shock', -1)
  assert.equal(fewer, plain.replace('1 Shock\n', ''))
  assert.equal(withCard(fewer, 'Shock', -1), fewer)
  assert.equal(cardsIn(withCard(fewer, 'Shock', -1, 'sideboard'), 'Shock'), 0)
  assert.equal(withCard(plain, 'Krenko, Mob Boss', -1).includes('Krenko'), false)
  assert.equal(withCard(plain, 'Opt', -1), plain)
  assert.equal(withCard('', 'Opt', 2), '2 Opt')
  assert.equal(withCard('4 Shock', 'Opt', 2), '4 Shock\n2 Opt')
  assert.equal(withCard('Commander\n1 Krenko, Mob Boss\n\nDeck\n', 'Opt', 1), 'Commander\n1 Krenko, Mob Boss\n\nDeck\n1 Opt\n')

  const all = { words: '', type: '', cost: '', colors: [], match: 'any', format: '', leader: false, identity: null }
  const find = query => withCards(packs.real, () => JSON.parse(engine.searchCards(json(queryOf({ ...all, ...query })))))
  assert.equal((await find({})).cards.length, 50)
  assert.equal((await find({ words: 'lightning bolt' })).cards[0].name, 'Lightning Bolt')
  const costly = await find({ type: 'Creature', colors: ['R', 'G'], match: 'all', cost: '7' })
  assert(costly.total > 3 && costly.cards.every(c => c.mana_value >= 7 && c.colors.includes('R') && c.colors.includes('G') && c.types.includes('Creature')))
  assert((await find({ colors: ['C'] })).cards.every(c => !c.colors.length))
  assert((await find({ cost: '2', format: 'pauper' })).cards.every(c => c.mana_value === 2))
  assert((await find({ leader: true, format: 'commander', words: 'krenko' })).cards.some(c => c.identity.join() === 'R'))
  assert((await find({ identity: ['R'] })).cards.every(c => c.identity.every(x => x === 'R')))
}

// A first game with explanations: something to read at every moment, and the long version only once.
{
  const { first } = packs.real
  const lessons = new Set()
  for (const from of [1, 100, 200]) {
    const guide = new Guide()
    const long = new Map()
    const read = table => {
      const lesson = guide.lesson(table)
      if (table.state.view.turn || table.myTurnToChoose) assert(lesson?.title && lesson.text)
      if (!lesson) return
      assert(!/undefined|null|NaN|\[object/.test(lesson.title + lesson.text), lesson.text)
      const [id] = lesson.question.split(' ')
      if (lesson.first) assert.equal(long.get(id) ?? lesson.question, lesson.question)
      if (lesson.first) long.set(id, lesson.question)
      lessons.add(id)
      if (table.hit) table.goOn()
    }
    const setup = await withCards(packs.real, () => {
      const [mine, theirs] = [first.mine, first.theirs].map(list => JSON.parse(engine.parseDeck(list)))
      assert([mine, theirs].every(d => d.main.reduce((n, [, count]) => n + count, 0) === 40))
      const setup = { format: 'open', seats: [{ name: 'Ann', deck: mine }, { name: 'Robin', deck: theirs, bot: 'rules' }] }
      return { ...setup, seed: goodStart(engine, setup, from) }
    })
    const table = new Table(engine, setup, { delay: 1, stops: 'useful', endTurn: true, hits: true, autoPay: true }, read)
    await table.run()
    assert.equal(table.state.view.active, 0)
    assert.equal(table.state.view.hand.filter(c => c.now.types.includes('land')).length, 3)
    for (let step = 0; !table.state.view.result; step++) {
      assert(step < 2000, 'the first game does not end')
      const { options } = table.state.decision
      if (table.fightAsked && options.length > 1 && step % 3) {
        table.pickAll()
        if (!table.planned.length) table.toggleFight(options.find(o => o.choice !== 'done'))
        await table.fight()
        table.error = null
      } else await table.choose(options.find(o => o.choice.play_land) ?? options[(step * 5) % options.length])
      assert.equal(table.error, null)
    }
    assert(long.has('over'))
  }
  for (const id of ['hand', 'land', 'creature', 'end', 'new', 'attack', 'block', 'hit', 'target', 'coming', 'theirs', 'over']) assert(lessons.has(id), `no lesson about ${id}`)
}

// The words that are explained under the picture of a card.
assert.deepEqual(JSON.parse(engine.termsIn('Flying, vigilance. {2}: draw 1. stun counter')).map(t => t.name), ['flying', 'vigilance', 'stun counter'])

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

// Damage for several creatures, or for the player behind them.
{
  const fighter = (name, power, toughness, ...keywords) => creature(name, power, toughness, { cost: '{G}', keywords: ['haste', ...keywords] })
  engine.useCards(JSON.stringify([cards[0], fighter('Big Boar', 6, 6, 'trample'), fighter('Small Bear', 2, 2), fighter('Old Snake', 3, 1, 'trample', 'deathtouch'), fighter('Strong Wolf', 4, 3)]))
  const deck = { main: [['Forest', 24], ['Big Boar', 8], ['Small Bear', 16], ['Old Snake', 6], ['Strong Wolf', 6]] }
  for (let seed = 1; seed <= 60; seed++) {
    await playGame({ format: 'open', seed, seats: [{ name: 'Ann', deck }, { name: 'Bot', deck, bot: seed % 2 ? 'random' : 'rules' }] }, { stops: 'useful', autoPay: true })
  }
  assert(shared.usual > 5 && shared.changed > 5, json(shared))

  const ways = { to: ['p1', 7, 8], need: new Map([[7, 2], [8, 3]]) }
  const after = (shares, ...moves) => moves.reduce((s, [place, by]) => s && shift(ways, s, place, by), new Map(shares.map((n, i) => [ways.to[i], n])))
  const is = (moved, shares) => assert.deepEqual(moved && [...moved.values()], shares)
  is(after([1, 2, 3], [7, 1]), [0, 3, 3])
  is(after([1, 2, 3], ['p1', 1]), null)
  is(after([1, 2, 3], [7, -1]), null)
  is(after([0, 3, 3], [7, -1]), [1, 2, 3])
  is(after([0, 3, 3], [8, 1], [8, 1]), [0, 1, 5])
  is(after([0, 1, 5], ['p1', 1]), null)
  is(after([0, 1, 5], [8, -1]), [0, 2, 4])
  is(after([1, 2, 3], ['p1', -1]), [0, 2, 4])
}

// Cards that send players into a dungeon find one, and those with stickers have some.
await withCards(packs.real, () => {
  const deck = JSON.parse(engine.parseDeck('20 Plains\n20 Veteran Dungeoneer'))
  const game = new engine.GameSession(json({ format: 'open', seed: 3, seats: ['Ann', 'Ben'].map(name => ({ name, deck, bot: 'rules' })) }))
  game.runBots(3000)
  const { events } = JSON.parse(game.handle(0, '{"type": "look"}'))
  assert(events.some(e => e.text?.includes(' ventures into ')))
  const names = new Set(JSON.parse(engine.cardNames()))
  assert(names.has('Lost Mine of Phandelver') && names.has('Goblin Coward Parade'))
})

// Two effects that replace the graveyard: one of them happens, and the buttons say which in few words.
await withCards(packs.real, async () => {
  const mine = { main: [['Plains', 24], ['Forest', 10], ['Rest in Peace', 8], ['Wheel of Sun and Moon', 8], ['Savannah Lions', 10]] }
  const seats = [{ name: 'Ann', deck: mine }, { name: 'Ben', deck: { main: [['Forest', 30], ['Grizzly Bears', 30]] }, bot: 'rules' }]
  const asked = new Set()
  for (let seed = 1; seed < 9 && !asked.size; seed++) {
    const table = new Table(engine, { format: 'open', seed, seats }, { ...defaults, delay: 0, hits: false }, () => {})
    await table.run()
    for (let i = 0; i < 300 && table.state.decision; i++) {
      const { decision } = table.state
      const { options } = decision
      if (kindOf(decision)[0] === 'instead_of_graveyard') for (const o of options) asked.add(insteadOf(table.withNames(o.text)))
      await table.choose(options.find(o => o.choice.play_land) ?? options.find(o => o.choice.cast) ?? options.find(o => ['pass', 'keep'].includes(o.choice)) ?? options[i % options.length])
    }
  }
  assert.deepEqual([...asked].sort(), ['Rest in Peace: exile it', "Wheel of Sun and Moon: put it on the bottom of its owner's library"])
  assert.equal(insteadOf('exile it'), 'Exile it')
  assert.equal(insteadOf('Apply Rest in Peace: If anything would go to a graveyard from anywhere, exile it instead.'), 'Rest in Peace: exile it')
  assert.equal(insteadOf('Apply Rest in Peace first'), 'Rest in Peace')
})

// Questions say what a yes and a no do, and how many are left, and the buttons say no more than that.
await withCards(packs.real, async () => {
  const mine = { main: [['Island', 18], ['Swamp', 14], ['Faerie Impostor', 10], ['Memnite', 6], ['Mycosynth Wellspring', 8], ['Bog Down', 8]] }
  const seats = [{ name: 'Ann', deck: mine }, { name: 'Ben', deck: { main: [['Swamp', 24], ['Mind Rot', 36]] }, bot: 'rules' }]
  const asked = new Map()
  for (let seed = 1; seed < 5; seed++) {
    const table = new Table(engine, { format: 'open', seed, seats }, { ...defaults, delay: 0, hits: false }, () => {})
    await table.run()
    const page = Object.assign(Object.create(View.prototype), { table, byObject: new Map() })
    for (let i = 0; i < 150 && table.state.decision; i++) {
      page.state = table.state
      const { options } = page.state.decision
      if (['may', 'may_pay', 'pay_extra', 'discard'].includes(kindOf(page.state.decision)[0])) asked.set(page.question(), options.map(o => page.label(o)).slice(0, 2).join())
      await table.choose(options.find(o => o.choice.play_land) ?? options.find(o => o.choice.cast) ?? options.find(o => ['pass', 'keep'].includes(o.choice)) ?? options[i % options.length])
    }
  }
  assert.equal(asked.get("Faerie Impostor: return another creature to its owner's hand? If not, sacrifice Faerie Impostor."), 'Yes,No')
  assert.equal(asked.get('Mycosynth Wellspring: search for a basic land card?'), 'Yes,No')
  assert.equal(asked.get('Bog Down: sacrifice 2 lands for kicker?'), 'Yes,No')
  assert(asked.has('Discard 2 cards.') && asked.has('Discard another card.'), [...asked.keys()].join('\n'))
})

// Who begins, if that is not left to chance. The record of such a game goes on like any other.
await withCards(packs.real, async () => {
  const deck = { main: [['Forest', 60]] }
  const seats = [{ name: 'Ann', deck }, { name: 'Bot 1', deck, bot: 'rules' }, { name: 'Bot 2', deck, bot: 'rules' }]
  const begins = ({ log }) => log.find(l => l.endsWith(' goes first'))
  for (const seed of ['1', '18446744073709551615']) {
    for (const first of [0, 1, 2]) {
      const setup = { format: 'sixty_card', seed, seats, first_player: first }
      const table = new Table(engine, setup, { ...defaults, delay: 0 }, () => {})
      assert.equal(begins(table), `${seats[first].name} goes first`)
      await table.run()
      await table.choose(table.state.decision.options[0])
      const again = new Table(engine, {}, { ...defaults, delay: 0 }, () => {}, {}, table.game.record())
      assert.deepEqual(again.state.view, table.state.view)
      assert.equal(again.setup.config.first_player, first)
    }
  }
})

// Cards that the player is no longer asked for in the turns of others, and answers for good.
await withCards(packs.real, async () => {
  const deck = { main: [['Plains', 20], ['Swamp', 4], ["Soul's Attendant", 18], ['Viscera Seer', 18]] }
  const seats = [{ name: 'Ann', deck }, { name: 'Bot', deck: { main: [['Mountain', 24], ['Lightning Bolt', 18], ['Goblin Piker', 18]] }, bot: 'rules' }]
  const counts = { hushed: 0, always: 0, aimed: 0 }
  for (let seed = 1; seed <= 12; seed++) {
    const table = new Table(engine, { format: 'open', seed, seats }, { ...defaults, delay: 0, hits: false, autoPay: 'always' }, () => {})
    await table.run()
    for (let step = 0; !table.ending && step < 400; step++) {
      const { decision, view } = table.state
      const [kind, info] = kindOf(decision)
      const theirs = view.active !== 0
      const pass = decision.options.find(o => o.choice === 'pass')
      if (kind === 'priority' && theirs && table.quiet.size) {
        // Something else can be used, or something aims at the player.
        const other = decision.options.some(o => !['pass', 'tap_for_mana'].includes(choiceOf(o)[0]) && view.battlefield.find(c => c.id === objectOf(o))?.now.name !== 'Viscera Seer')
        assert(other || view.stack.length, 'asked for a card that the player does not want to be asked for')
        if (!other) counts.aimed++
      }
      if (table.hushed.length) {
        assert.deepEqual(table.hushed, ['Viscera Seer'])
        assert(theirs && !table.quiet.size)
        const { revision } = table.state
        await table.hush()
        assert(table.state.revision > revision && !table.error)
        assert.match(table.log.join(), /no longer asked for Viscera Seer in the turns of others/)
        assert.equal(table.unasked[0], 'Viscera Seer')
        counts.hushed++
      } else if (kind === 'may') {
        const key = table.effectAsked
        assert.equal(table.decidedBefore, table.decided.has(key))
        assert(!table.always.has(key) || table.settings.fullControl)
        const yes = decision.options.find(o => o.choice === 'yes')
        if (!table.decidedBefore) {
          await table.choose(yes)
          continue
        }
        const { life } = view.players[0]
        await table.decideFrom(yes)
        assert(table.ending || table.state.view.players[0].life !== life || table.state.view.turn !== view.turn)
        assert.match(table.unasked.at(-1), /^Soul's Attendant: always yes$/)
        counts.always++
      } else {
        const play = theirs ? null : decision.options.find(o => o.choice.play_land) ?? decision.options.find(o => o.choice.cast)
        await table.choose(play ?? pass ?? decision.options.find(o => o.choice === 'done') ?? decision.options[0])
      }
      assert.equal(table.error, null)
    }
    if (table.ending) continue
    table.askAgain()
    assert.deepEqual([table.unasked, table.quietOption], [[], undefined])
  }
  assert(Object.values(counts).every(n => n > 2), json(counts))
})

// What the others did since the player's last turn, and what it took from the player.
{
  const news = new News(0)
  const said = (text, type, more) => ({ text, event: { type, ...more } })
  const turn = player => said(`--- Turn 1: Player ${player + 1} ---`, 'turn_began', { player })
  const gone = (name, owner, more) => said(`${name} goes to Graveyard`, 'moved', { from: 'battlefield', to: 'graveyard', owner, ...more })
  const first = [said('Player 2 casts Bolt targeting Player 1', 'spell_cast', { player: 1 }), said(null, 'life_lost', { player: 0, amount: 3 })]
  news.add(first)
  assert.deepEqual(news.lines(), ['You lost 3 life.', 'Player 2 cast Bolt (on Player 1).'])
  assert(!news.again)
  news.add([turn(0), said('Player 1 casts Bear', 'spell_cast', { player: 0 })])
  assert.deepEqual(news.lines().length, 2)
  const attack = (name, defender, whom) => said(`${name} attacks ${whom}`, 'attacked', { defender })
  const second = [
    turn(2), said(null, 'attackers_declared', { player: 2 }),
    attack('Bear', { player: 0 }, 'Player 1'), attack('Bear', { player: 0 }, 'Player 1'), attack('Wolf', { player: 1 }, 'Player 2'),
    said(null, 'life_lost', { player: 0, amount: 2 }), said(null, 'life_lost', { player: 0, amount: 2 }), said(null, 'life_lost', { player: 1, amount: 9 }),
    gone('Night Child', 0), gone('Night Child', 0), gone('Wall', 1), gone('Half', 0, { part: true }),
    said('Player 1 discards Shock', 'discarded', { player: 0 }), said('Player 2 loses (Life)', 'player_lost', { player: 1 }),
    said('Player 3 uses Staff', 'ability_activated', { player: 2 }),
  ]
  news.add(second)
  assert(news.again)
  assert.deepEqual(news.lines(), ['You lost 4 life, Night Child ×2 and Shock.', 'Player 2 is out of the game.', 'Player 3 used Staff; attacked you with Bear ×2; attacked Player 2 with Wolf.'])
  news.add([turn(0), turn(1)])
  assert.deepEqual(news.lines(), [])
  news.add(Array.from({ length: 11 }, (_, i) => said(`Player 2 casts Card ${i}`, 'spell_cast', { player: 1 })))
  assert.match(news.lines()[0], /Card 7 and 3 more\.$/)

  const sounds = [[first, 'hit'], [second, 'lost', 1], [second, 'attack', 3], [second, 'turn', 2], [[turn(0)], 'turn'], [[turn(1)], null], [[said(null, 'land_played', {})], 'card'],
    [[said('', 'game_over', { result: { won: 0 } })], 'won'], [[said('', 'game_over', { result: 'draw' })], 'lost']]
  for (const [events, sound, seat = 0] of sounds) assert.equal(soundOf(events, seat), sound)
}

// How a game ended, for somebody who gives up, and for somebody who watches.
{
  const deck = JSON.parse(engine.parseDeck('60 Forest'))
  const start = async (...bots) => {
    const table = new Table(engine, { format: 'open', seed: 3, seats: [{ name: 'Ann', deck }, ...bots.map(name => ({ name, deck, bot: 'rules' }))] }, { delay: 0, stops: 'useful', autoPay: true }, () => {})
    await table.run()
    return table
  }
  const two = await start('Ben')
  assert.deepEqual([two.ending, two.after], [null, null])
  two.nextCard(0)
  assert.equal(two.after, null)
  await two.concede()
  assert.deepEqual(two.ending, {
    head: 'The game is over', title: 'Ben wins', why: 'You gave up before the first turn.', over: true,
    players: [{ seat: 0, name: 'Ann', life: 20, lost: true, words: 'gave up before the first turn' }, { seat: 1, name: 'Ben', life: 20, lost: false, words: 'won' }],
  })
  assert(two.log.includes('Ann gave up'))

  // Then they look at what nobody played: the next cards, and the hand of the bot.
  const forest = two.state.view.hand[0].card
  const [mine, bots] = two.after
  assert.deepEqual(mine, { seat: 0, name: 'Ann', mine: true, bot: false, shown: false, hand: null, next: [], left: 53 })
  assert.deepEqual(bots, { ...mine, seat: 1, name: 'Ben', mine: false, bot: true })
  two.nextCard(0)
  two.nextCard(0)
  assert.deepEqual(two.after, [{ ...mine, next: [forest, forest], left: 51 }, bots])
  two.showHand(1)
  two.nextCard(1)
  two.showHand(0)
  assert.deepEqual(two.after[1], { ...bots, shown: true, hand: Array(7).fill(forest), next: [forest], left: 52 })
  assert.deepEqual([two.after[0].hand.length, two.log.slice(-2)], [7, ['Ben shows their hand', 'Ann shows their hand']])
  for (let i = 0; i < 60; i++) two.nextCard(0)
  assert.deepEqual([two.after[0].next.length, two.after[0].left, two.ending.title], [53, 0, 'Ben wins'])
  assert.equal(new Guide().lesson(two).title, 'You gave up this game')

  const four = await start('Ben', 'Cat')
  const going = four.concede()
  assert.deepEqual([four.ending.title, four.ending.over, four.ending.why], ['You are out of the game', false, 'You gave up before the first turn. The others play on.'])
  await going
  assert.match(four.ending.title, /^(Ben|Cat) wins$/)
  assert.match(four.ending.why, /^(Ben|Cat) had to draw a card from an empty library in turn \d+\.$/)
  // Somebody in this seat who only watches is not "you".
  four.bots[0] = true
  assert.equal(four.ending.players[0].words, 'gave up before the first turn')
  const { state } = four
  four.state = { ...state, view: { ...state.view, result: 'draw', players: state.view.players.map(p => ({ ...p, lost: false })) } }
  assert.equal(four.ending.title, 'Nobody wins')
  assert.match(four.ending.why, /^It was over in turn/)
}

// The player can tap a land before there is anything to pay, while the engine pays for everything else. The game waits for
// them in that step, also if they can't use the mana, and they can take it back.
{
  const seats = [{ name: 'Ann', deck: { main: [['Forest', 40]] } }, { name: 'Bot', deck: { main: [['Forest', 40]] }, bot: 'rules' }]
  const table = new Table(engine, { format: 'open', seed: 5, first_player: 0, seats }, { ...defaults, delay: 0 }, () => {})
  await table.run()
  const option = name => table.state.decision.options.find(o => choiceOf(o)[0] === name)
  await table.choose(option('keep'))
  await table.choose(option('play_land'))
  const { step } = table.state.view
  const land = () => table.state.view.battlefield.find(c => c.now.controller === 0)
  await table.choose(option('tap_for_mana'))
  assert(land().tapped && table.state.view.step === step && table.state.can_take_back)
  await table.takeBack()
  assert(!land().tapped && table.state.view.step === step && option('tap_for_mana'))
  // Nothing has to be paid for, and nobody casts anything.
  assert.equal(await table.payment(option('pass')), null)
  assert.equal(await table.payment(), null)
}

// What the engine says that it would tap is what it taps.
{
  const seats = [{ name: 'Ann', deck: { main: [['Mountain', 20], ['Shock', 20]] } }, { name: 'Bot', deck: { main: [['Forest', 40]] }, bot: 'rules' }]
  const table = new Table(engine, { format: 'open', seed: 5, first_player: 0, seats }, { ...defaults, delay: 0 }, () => {})
  await table.run()
  for (let i = 0; i < 100; i++) {
    const { options } = table.state.decision
    const cast = options.find(o => o.choice.cast)
    if (cast) {
      const { objects, cost, life } = await table.payment(cast)
      assert.deepEqual([objects.length, cost, life], [1, '{R}', 0])
      await table.choose(cast)
      assert.deepEqual((await table.payment()).objects, objects)
      while (kindOf(table.state.decision)[0] !== 'priority') await table.choose(table.state.decision.options[0])
      assert(table.state.view.battlefield.find(c => c.id === objects[0]).tapped)
      break
    }
    assert(i < 99, 'nothing to cast')
    await table.choose(options.find(o => o.choice.play_land || o.choice === 'keep') ?? options[0])
  }
}

// What the engine doesn't say about a card is null, such as the colors of most cards and the size of what is no creature.
await withCards(packs.real, () => {
  const card = name => JSON.parse(engine.card(name))
  assert.deepEqual(['Shock', 'Opt', 'Forest', 'Sol Ring', 'Niv-Mizzet, Parun'].map(name => printedColor(card(name))), ['red', 'blue', 'green', 'grey', 'gold'])
  assert.equal(tokenQuery(card('Treasure')), '(!"Treasure" c=c)')
  const here = { name: 'Treasure', colors: [] }
  assert.deepEqual([here, { ...here, name: 'Clue' }, { ...here, colors: ['R'] }].map(c => isToken(card('Treasure'), c)), [true, false, false])
  const bear = { name: 'Bear', power: 2, toughness: 2, colors: ['G'] }
  assert.equal(tokenQuery(bear), '(!"Bear" c=G pow=2 tou=2)')
  const other = { name: 'Bear', power: '2', toughness: '2', colors: ['G'] }
  assert.deepEqual([other, { ...other, power: '4' }, { ...other, power: '*' }].map(c => isToken(bear, c)), [true, false, false])
  assert(isToken({ ...bear, power: 0, toughness: 0 }, { ...other, power: '*', toughness: '*' }))
})

// The official symbols: both ways to write one mean the same, and only pictures from Scryfall are used.
{
  assert.deepEqual(['U/W', 'W/U', 'w/u', 'G/W/P', '2/R', '10', 'T'].map(symbolKey), ['U/W', 'U/W', 'U/W', 'G/P/W', '2/R', '10', 'T'])
  const at = name => `https://svgs.scryfall.io/card-symbols/${name}.svg`
  const data = [['{W/U}', 'WU'], ['{R}', 'R'], ['{Z}', 'Z', true], ['{"}', 'R'], ['{G}', 'G") , url("x']].map(([symbol, name, funny = false]) => ({ symbol, svg_uri: at(name), funny }))
  assert.deepEqual(addresses({ data: [...data, { symbol: '{B}', svg_uri: 'https://example.org/B.svg', funny: false }] }), [['U/W', at('WU')], ['R', at('R')]])
}

// The ways back to rooms: the newest first, each seat once, and only as long as it can still be there.
{
  const stored = new Map([['settings', '{}']])
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    get length() { return stored.size }, key: i => [...stored.keys()][i] ?? null, getItem: key => stored.get(key) ?? null,
    setItem: (key, text) => stored.set(key, text), removeItem: key => stored.delete(key),
  } })
  const seat = (token, more) => ({ address: 'ws://localhost:7777/play', room: 'KXP7QD', token, name: 'Ann', others: ['Ben'], playing: true, ...more })
  const tokens = () => keptSeats().map(s => s.token)
  /** As if they had been kept so many days earlier. */
  const age = (token, days) => stored.set(`online-seat/${token}`, JSON.stringify({ ...JSON.parse(stored.get(`online-seat/${token}`)), at: Date.now() - days * 86400000 }))
  assert.deepEqual(tokens(), [])
  for (const s of [seat('a'), seat('b', { name: 'Cara', playing: false }), seat('a', { others: [] })]) keepSeat(s)
  age('b', 0.5)
  assert.deepEqual(keptSeats().map(({ token, name, others }) => [token, name, others]), [['a', 'Ann', []], ['b', 'Cara', ['Ben']]])
  // Two days later, a game can still be on, but nobody waits in the room without one.
  for (const token of ['a', 'b']) age(token, 2)
  assert.deepEqual(tokens(), ['a'])
  dropSeat(seat('a'))
  // Something else in that place does no harm.
  for (const text of ['{}', '[null]', 'x']) {
    stored.set('online-seat/c', text)
    assert.deepEqual(tokens(), [])
  }
  assert.deepEqual([...stored.keys()], ['settings'])
  delete globalThis.localStorage
}

// The words of each mode, out of the text of a card or of one of its abilities.
assert.deepEqual(modesIn('{1}, sacrifice this: choose 1: 2 damage to target creature; or draw 1, then discard 1.', 2), ['2 damage to target creature', 'Draw 1, then discard 1'])
assert.deepEqual(modesIn('An opponent chooses 1: draw 3; or gain 4 life. This can\'t be copied.', 2), ['Draw 3', 'Gain 4 life'])
assert.deepEqual(modesIn('Choose 1 to 2: (+ {3}) draw 1; or draw 2', 2), ['(+ {3}) draw 1', 'Draw 2'])
assert.deepEqual(modesIn('Choose 1: draw 1; or draw 2; or draw 3.'), ['Draw 1', 'Draw 2', 'Draw 3'])
for (const [text, count] of [['Draw 2.', undefined], ['Draw 2.', 2], ['Choose 1: draw 1; or draw 2; or draw 3.', 2], ['', 2], [undefined, 0]]) assert.deepEqual(modesIn(text, count), [])

// What others aim at the player is shown, also if there is no answer to it, but not while the player skips the turn.
{
  const ask = (targets, more, skip) => autoChoice({
    seat: 0, decision: { kind: 'priority', options: [{ index: 0, choice: 'pass' }] },
    view: { turn: 3, active: 1, step: 'end', battlefield: [{ id: 7, now: { controller: 0 } }, { id: 8, now: { controller: 1 } }], stack: [{ id: 20, controller: 0, targets: [] }, { id: 21, controller: 1, targets }], ...more },
  }, { stops: 'useful', hits: true }, skip) === undefined
  assert(ask([{ player: 0 }]) && ask([{ object: 8 }, { object: 7 }]) && ask([{ object: 20 }]))
  assert(!ask([]) && !ask([{ player: 1 }]) && !ask([{ object: 8 }]) && !ask([{ player: 0 }], {}, { turn: 3 }))
  const blocks = (defender, hits = true) => autoChoice({
    seat: 0, decision: { kind: 'declare_blockers', options: [{ index: 0, choice: 'done' }] },
    view: { turn: 3, active: 1, step: 'declare_blockers', battlefield: [{ id: 7, now: { controller: 0 } }], stack: [], combat: [{ attacker: 8, defender, blockers: [] }] },
  }, { stops: 'useful', hits }) === undefined
  assert(blocks({ player: 0 }) && blocks({ object: 7 }) && !blocks({ player: 2 }) && !blocks({ player: 0 }, false))
}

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

// Every step of a fight asks whoever can do something, in everybody's turns. Without an attack, only its beginning does.
{
  const fight = ['begin_combat', 'declare_attackers', 'declare_blockers', 'first_strike_damage', 'combat_damage', 'end_combat']
  const asks = (active, more) => steps.filter(step => {
    const s = state(step)
    return autoChoice({ ...s, view: { ...s.view, active, combat: [], ...more } }, settings) === undefined
  })
  const [main, last] = ['precombat_main', 'postcombat_main']
  // The attackers are still there, or all of them are gone.
  for (const more of [{ attacked: true }, { combat: [{ attacker: 1, blockers: [] }] }]) {
    assert.deepEqual(asks(0, more), [main, ...fight, last])
    assert.deepEqual(asks(1, more), [...fight, 'end'])
  }
  assert.deepEqual(asks(0), [main, 'begin_combat', last])
  assert.deepEqual(asks(1), ['begin_combat', 'end'])
  // Nothing of their own on the stack is worth a question, and going on to somewhere else passes the fight.
  const own = state('declare_attackers', { controller: 0 })
  assert.equal(autoChoice({ ...own, view: { ...own.view, attacked: true } }, settings).choice, 'pass')
  const way = state('declare_attackers')
  assert.equal(autoChoice({ ...way, view: { ...way.view, attacked: true } }, settings, { turn: 3 }).choice, 'pass')
  assert.equal(onwards({ step: 'declare_attackers', attacked: true, combat: [] }), 'Go to blocks')
  assert.equal(onwards({ step: 'declare_attackers', combat: [] }), undefined)
  assert.equal(onwards({ step: 'upkeep', combat: [] }), undefined)
}

// Mana that is lost at the end of the step does not go without a word. With nothing to use it for, that is only about
// what the player tapped on purpose.
{
  const draw = (mana, tapped, options, skip) => {
    const s = state('draw')
    const decision = { ...s.decision, options: s.decision.options.slice(0, options) }
    return autoChoice({ ...s, view: { ...s.view, players: [{ mana_leaves: [0, 0, 0, mana, 0, 0] }] }, decision }, settings, skip, tapped) === undefined
  }
  for (const skip of [null, { turn: 3 }]) assert(draw(1, false, 2, skip) && !draw(0, true, 2, skip) && !draw(1, false, 1, skip))
  assert(draw(1, true, 1) && !draw(0, true, 1))
}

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

// The player ends their own turn, also with nothing left to use. Skipping it still works, unless they marked a stop.
{
  const passes = (step, active, ...stack) => {
    const s = state(step, ...stack)
    return { ...s, view: { ...s.view, active }, decision: { kind: 'priority', options: [{ index: 0, choice: 'pass' }] } }
  }
  const end = { ...settings, endTurn: true }
  const ask = (...args) => autoChoice(...args) === undefined
  assert(ask(passes('postcombat_main', 0), end))
  assert(!ask(passes('postcombat_main', 0), settings))
  assert(!ask(passes('postcombat_main', 1), end))
  assert(!ask(passes('precombat_main', 0), end))
  assert(!ask(passes('postcombat_main', 0, { controller: 1 }), end))
  assert(!ask(passes('postcombat_main', 0), end, nextTurn))
  assert(ask(passes('postcombat_main', 0), { ...end, stopAt: { mine: ['postcombat_main'], theirs: [] } }, nextTurn))
}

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

// Face-down cards, emblems, the monarch and so on come from the rules. No pack has them, but the page draws them, too.
{
  const everything = {
    name: 'Everything at Once', cost: '{0}', types: ['sorcery'],
    spell: { effects: [
      { gain_title: { title: 'monarch' } }, { gain_title: { title: 'initiative' } }, { speed_up: 'you' }, { the_ring_tempts: 'you' },
      { get_counters: { kind: 'rad', count: 1 } }, { emblem: { abilities: [], text: 'Nothing.' } },
      { manifest: { what: { top_cards: { count: 1 } } } }, { manifest: { what: { top_cards: { count: 1 } }, cloak: true } },
    ] },
  }
  engine.useCards(JSON.stringify([cards[0], everything]))
  const names = JSON.parse(engine.cardNames())
  const deck = { main: [['Forest', 30], [everything.name, 30]] }
  const table = new Table(engine, { format: 'open', seed: 2, seats: [{ name: 'Ann', deck }, { name: 'Ben', deck, bot: 'rules' }] }, { delay: 0, ...settings }, () => {})
  await table.run()
  const found = new Set()
  for (let i = 0; i < 40 && table.state.decision; i++) {
    const { options } = table.state.decision
    await table.choose(options.find(o => o.choice.cast) ?? options[0])
    const { players, battlefield } = table.state.view
    for (const { card, now } of [...battlefield, ...players.flatMap(p => p.command)]) {
      const definition = definitionOf(card, front => JSON.parse(engine.card(names[front])))
      if (!names.includes(now.name)) found.add(now.name)
      if (!names.includes(now.name)) assert.equal(definition.name, '')
    }
  }
  assert.deepEqual([...found].sort(), ['', 'Emblem', 'Radiation', 'Speed', 'The Initiative', 'The Monarch', 'The Ring'])
}

// What something has at the moment beyond its card: for a while, under a condition, or from something else.
{
  const rule = (affects, gives, more) => ({ static: { affects, gives, ...more } })
  const until = (cost, gives) => ({ activated: { cost, do: { effects: [{ modify: { what: 'this', gives } }] } } })
  const own = [
    { ...land('Forest'), supertypes: ['basic'], subtypes: ['Forest'] },
    creature('Oath Keeper', 1, 1, { cost: '{G}', keywords: ['flying'], abilities: [
      until([{ mana: '{G}' }], [{ add_keyword: 'indestructible' }, { add_keyword: { protection: { color: 'R' } } }]), rule('this', [{ rule: 'cant_block' }]),
      rule('this', [{ add_keyword: 'vigilance' }], { if: { matches: ['this', 'attacking'] } }),
    ] }),
    { name: 'Tight Net', cost: '{G}', types: ['enchantment'], abilities: [
      rule({ type: 'creature' }, [{ rule: 'cant_attack' }, { add_ability: until(['tap'], [{ add_pt: [1, 1] }]) }]),
    ] },
  ]
  engine.useCards(JSON.stringify(own))
  const deck = { main: [['Forest', 25], ['Oath Keeper', 25], ['Tight Net', 10]] }
  const table = new Table(engine, { format: 'open', seed: 3, seats: [{ name: 'Ann', deck }, { name: 'Ben', deck: { main: [['Forest', 60]] }, bot: 'rules' }] }, { delay: 0, ...settings }, () => {})
  await table.run()
  const found = new Set()
  for (let i = 0; i < 150 && table.state.decision && table.state.view.turn < 20; i++) {
    const { options } = table.state.decision
    const wanted = ['play_land', 'cast', 'activate', 'keep'].map(k => options.find(o => choiceOf(o)[0] === k)).find(Boolean)
    await table.choose(wanted ?? options[0])
    for (const c of table.state.view.battlefield) {
      const printed = own.find(d => d.name === c.now.name)
      found.add(`${c.now.name}: ${gained(c, printed)}`)
      assert.deepEqual(lost(c, printed), [])
    }
  }
  for (const words of ['Forest: ', 'Oath Keeper: ', "Oath Keeper: Can't attack,1 more ability", "Oath Keeper: Indestructible,Protection from red,Can't attack,1 more ability"]) assert(found.has(words), `${words} is not in ${[...found].join('; ')}`)

  const has = (keywords, restrictions = []) => ({ now: { keywords, restrictions } })
  const words = k => gained(has([k]), { types: ['creature'] })[0]
  assert.deepEqual([{ ward: '{2}' }, { landwalk: { subtype: 'Forest' } }, { protection: { any_of: [{ color: 'W' }, { color: 'B' }] } }, { protection: 'any' }, { protection: { chosen: 'color' } }, { hexproof_from: { type: 'artifact' } }].map(words),
    ['Ward {2}', 'Forestwalk', 'Protection from white and black', 'Protection from everything', 'Protection from some things', 'Hexproof from artifacts'])
  assert.deepEqual(lost(has(['reach']), { types: ['creature'], keywords: ['flying', 'reach'] }), ['Flying'])
  assert.deepEqual(gained(has(['flying']), null), [])
  assert.deepEqual(gained(has(['siege', 'flying', 'flying']), { types: ['battle'], keywords: ['flying'] }), ['Flying'])
  assert.deepEqual([few(['a', 'b', 'c']), few(['a', 'b', 'c', 'd'])], [['a', 'b', 'c'], ['a', 'b', '+2 more']])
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

// After a mulligan, the player chooses the cards for the bottom, and can change their mind until they say that it ends.
{
  engine.useCards()
  const free = (id, free_mulligan) => ({ id, name: id, min_players: 2, max_players: 6, config: { free_mulligan } })
  engine.useFormats(JSON.stringify([free('kind', true), free('strict', false)]))
  const deck = JSON.parse(engine.parseDeck('30 Forest\n30 Timber Bear'))
  const begin = async (bots, more) => {
    const seats = [{ name: 'Ann', deck }, ...Array.from({ length: bots }, (_, i) => ({ name: `Ben ${i}`, deck, bot: 'rules' }))]
    const table = new Table(engine, { format: 'open', seed: 4, seats, ...more }, { ...defaults, delay: 0 }, () => {})
    await table.run()
    return table
  }
  const kind = table => kindOf(table.state.decision)[0]
  const again = async table => {
    assert.equal(kind(table), 'mulligan')
    await table.choose(table.state.decision.options.find(o => o.choice === 'mulligan'))
  }
  const hand = table => table.state.view.hand.map(c => c.id)
  /** The hand is kept, and the game goes on with it. */
  const begun = (table, cards) => assert.deepEqual([table.error, table.toBottom, table.mulligans > 0 && kind(table) === 'mulligan', hand(table).slice(0, cards.length)], [null, null, false, cards])

  // What a hand costs: none without a mulligan, and the first one is free with more than two players or if the format says so.
  for (const [bots, format, taken, cost] of [[1, null, 0, 0], [1, null, 1, 1], [1, null, 3, 3], [2, null, 1, 0], [2, null, 2, 1], [1, 'kind', 1, 0], [1, 'kind', 2, 1], [2, 'strict', 1, 1]]) {
    const table = await begin(bots, format && { format })
    for (let i = 0; i < taken; i++) await again(table)
    const what = JSON.stringify([bots, format, taken])
    assert.deepEqual([table.mulligans, table.mulliganCost, table.toBottom], [taken, cost, null], what)
    const cards = hand(table)
    await table.keepHand()
    assert.equal(table.toBottom?.need ?? 0, cost, what)
    if (cost) {
      for (const id of cards.slice(0, cost)) table.toggleBottom(id)
      await table.endMulligan()
    }
    begun(table, cards.slice(cost))
    assert.equal(table.log.filter(line => line === 'Ann keeps').length, 1, what)
  }

  const table = await begin(1)
  await again(table)
  await again(table)
  const cards = hand(table)
  table.keepHand()
  const { revision } = table.state
  assert.deepEqual(table.toBottom, { cards, need: 2, chosen: [], back: true })
  // Nothing ends without enough cards, and a third one has to wait until one comes back.
  table.toggleBottom(cards[1])
  assert.equal(table.endMulligan(), undefined)
  for (const id of [cards[4], cards[5]]) table.toggleBottom(id)
  assert.deepEqual(table.toBottom.chosen, [cards[1], cards[4]])
  for (const id of [cards[1], cards[6], 12345]) table.toggleBottom(id)
  assert.deepEqual(table.toBottom.chosen, [cards[4], cards[6]])
  // On the way back, all of it is forgotten, and the engine has heard nothing of it.
  table.unkeep()
  assert.deepEqual([table.toBottom, kind(table), table.state.revision], [null, 'mulligan', revision])
  table.keepHand()
  for (const id of [cards[6], cards[0]]) table.toggleBottom(id)
  assert.equal(table.state.revision, revision)
  await table.endMulligan()
  begun(table, cards.slice(1, 6))

  // With one card, a click on another one is enough.
  const other = await begin(1)
  await again(other)
  const seven = hand(other)
  other.keepHand()
  for (const id of [seven[0], seven[3]]) other.toggleBottom(id)
  assert.deepEqual(other.toBottom.chosen, [seven[3]])
  other.toggleBottom(seven[3])
  assert.deepEqual(other.toBottom.chosen, [])
  other.toggleBottom(seven[2])
  await other.endMulligan()
  begun(other, seven.filter((_, i) => i !== 2))

  // A game that somebody left in the middle of this question goes on there.
  const first = await begin(1)
  for (let i = 0; i < 3; i++) await again(first)
  const before = hand(first)
  for (const choice of ['keep', null]) await first.choose(first.state.decision.options.find(o => !choice || o.choice === choice))
  const later = new Table(engine, null, { ...defaults, delay: 0 }, () => {}, {}, first.game.record())
  await later.run()
  assert.deepEqual(later.toBottom, { cards: before.slice(1), need: 2, chosen: [], back: false })
  later.unkeep()
  for (const id of [before[6], before[1]]) later.toggleBottom(id)
  await later.endMulligan()
  begun(later, before.slice(2, 6))
}

// The same in whole games. Ann never casts anything, so all questions come from the settings.
{
  engine.useCards()
  const deck = JSON.parse(engine.parseDeck('30 Forest\n30 Timber Bear'))
  const setup = { format: 'open', seed: 5, seats: [{ name: 'Ann', deck }, { name: 'Ben', deck, bot: 'rules' }] }
  /** The steps in which Ann was asked to act, by turn, for the turns that went to their end. */
  const watch = async (settings, go) => {
    const table = new Table(engine, setup, { delay: 1, stops: 'useful', autoPay: true, ...settings }, () => {})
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
  const ended = Array.from(await watch({ endTurn: true }, pass))
  const first = ended.findIndex(t => t?.mine)
  const own = ended.filter((_, i) => i % 2 === first % 2)
  assert(own.length > 3 && own.every(t => t?.steps.has('postcombat_main')), `${own.length} turns`)
  // Full control asks in every step that comes, and does not skip.
  const turns = await watch({ fullControl: true }, pass)
  for (const { steps: seen } of turns) for (const step of ['upkeep', 'precombat_main', 'begin_combat', 'end_combat', 'postcombat_main', 'end']) assert(seen.has(step), step)
  const table = new Table(engine, setup, { delay: 1, stops: 'useful' }, () => {})
  await table.run()
  while (table.state.view.step !== 'precombat_main') await table.choose(table.state.decision.options[0])
  table.skip = { turn: table.state.view.turn }
  const { revision } = table.state
  table.setFullControl(true)
  await table.skipTo()
  assert.deepEqual([table.skip, table.state.revision], [null, revision])
}

// A record goes on where the game was, with everything in the log, and comes to the same end.
{
  engine.useCards()
  const deck = JSON.parse(engine.parseDeck('30 Forest\n30 Timber Bear'))
  const setup = { format: 'open', seed: 5, seats: [{ name: 'Ann', deck }, { name: 'Ben', deck, bot: 'rules' }] }
  const table = new Table(engine, setup, { delay: 0, ...settings }, () => {})
  await table.run()
  const next = t => t.choose(t.state.decision.options.find(o => o.choice.play_land || o.choice.cast) ?? t.state.decision.options[0])
  while (table.state.view.turn < 6) await next(table)
  const record = table.game.record()
  const again = new Table(engine, null, { delay: 0, ...settings }, () => {}, {}, record)
  await again.run()
  // Of what happened, only what is new since the last answer comes each time.
  const now = ({ state: { events, ...state }, log, game }) => [state, log, game.record()]
  assert.deepEqual(now(again), now(table))
  assert.deepEqual(again.setup.seats, setup.seats.map(s => ({ ...s, deck: again.setup.seats[0].deck })))
  await next(again)
  assert(again.state.revision > table.state.revision)
  const other = JSON.stringify({ ...JSON.parse(record), engine: 'another one' })
  assert.throws(() => new Table(engine, null, settings, () => {}, {}, other), { refused: true })
  assert.throws(() => new Table(engine, { ...setup, format: 'none' }, settings, () => {}), { refused: false })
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
      if (way === 'attack') table.toggleFight(did('attack'))
      else if (way === 'all') table.pickAll()
      if (way === 'none') await table.skipTo('end')
      else await table.fight()
      if (skipping) count[way]++
      if (way === 'none') assert(table.state.view.turn > view.turn || !fighters(table.state.view, 0).length)
      else assert.equal(table.skip, null, way)
    } else if (did('block') && skipping) {
      table.toggleFight(did('block'))
      await table.fight()
      count.block++
      assert.equal(table.skip, null, 'block')
    } else if (kind === 'priority' && !did('play_land') && !did('cast')) await table.skipTo()
    else await table.choose(did('play_land') ?? did('cast') ?? did('done') ?? did('pass') ?? options[0])
    assert.equal(table.error, null)
  }
  for (const [way, n] of Object.entries(count)) assert(n, way)
}

// A fight is planned first, and can be changed until it begins. The rules can want something else.
{
  const can = ability => ({ cost: '{0}', abilities: [{ static: { affects: 'this', gives: [ability] } }] })
  engine.useCards(JSON.stringify([
    creature('Bear', 2, 2, { cost: '{0}' }), creature('Wall', 0, 9, { cost: '{0}', keywords: ['defender'] }),
    creature('Brute', 2, 2, can({ rule: 'must_attack' })), creature('Guard', 1, 9, can({ block_more: 1 })),
    creature('Tiger', 1, 1, can({ combat: { max_blockers: 1 } })), creature('Giant', 1, 1, can({ combat: { min_blockers: 3 } })),
    creature('Sneak', 1, 1, { cost: '{0}', keywords: ['menace'] }),
    { ...land('Forest'), supertypes: ['basic'], subtypes: ['Forest'] },
    { name: 'Toll', cost: '{0}', supertypes: ['legendary'], types: ['enchantment'], abilities: [{ attack_cost: { cost: '{1}' } }] },
  ]))
  /** A game up to the first time that Ann has to say who does this. Ben uses and attacks with what he has. */
  const until = async (kind, mine, theirs, ready = () => true) => {
    const deck = names => ({ main: names.map(name => [name, 60 / names.length]) })
    const first = (options, ...names) => names.map(name => options.find(o => choiceOf(o)[0] === name)).find(Boolean) ?? options[0]
    const ben = { choose: async ({ decision: { options } }) => ({ option: first(options, 'cast', 'attack', 'pass', 'done').index }) }
    const seats = [{ name: 'Ann', deck: deck(mine) }, { name: 'Ben', deck: deck(theirs), bot: 'rules' }]
    const table = new Table(engine, { format: 'open', seed: 4, seats }, { delay: 0, fullControl: true, autoPay: true }, () => {}, { 1: ben })
    await table.run()
    for (let i = 0; table.state.decision.kind !== kind || !ready(table); i++) {
      assert(i < 300 && !table.state.view.result, `${kind}: ${mine} / ${theirs}`)
      const { options } = table.state.decision
      await table.choose(first(options, 'play_land', 'cast', 'pass', 'done'))
    }
    return table
  }
  const nameOf = (table, id) => table.state.view.battlefield.find(c => c.id === id).now.name
  /** Plans for creatures with this name, as many as there are in `whom`: who they attack or block. */
  const plan = (table, name, ...whom) => {
    for (const target of whom) {
      const taken = table.planned.map(o => o.choice.block?.blocker ?? o.choice.attack.attacker)
      const option = table.state.decision.options.find(({ choice: { attack, block } }) => {
        const id = attack?.attacker ?? block?.blocker
        return id !== undefined && nameOf(table, id) === name && !taken.includes(id) && (attack || block.attacker === target)
      })
      assert(option, `${name} can do that`)
      table.toggleFight(option)
    }
  }
  const attackers = (table, name) => table.state.view.combat.filter(a => nameOf(table, a.attacker) === name).map(a => a.attacker)
  const inPlay = (table, name) => table.state.view.battlefield.filter(c => c.now.controller === 0 && c.now.name === name).length

  // One creature alone: nothing happens before the button is pressed, and it can stay at home.
  const quiet = await until('declare_attackers', ['Bear'], ['Wall'])
  const { revision } = quiet.state
  quiet.settings.fullControl = false
  plan(quiet, 'Bear', null)
  assert.deepEqual([quiet.combat.length, quiet.state.view.combat.length, quiet.state.revision], [1, 0, revision])
  assert.equal(quiet.skipOption, undefined)
  const [{ attacker }] = quiet.combat
  assert.deepEqual(quiet.fightAhead, { plan: [{ creature: attacker, against: { player: 1 } }] })
  const { view, names } = quiet.state
  const words = { view, names, you: 0, nameOf: id => nameOf(quiet, id) }
  const seen = await quiet.foresee(quiet.fightAhead)
  assert.deepEqual(foretold(seen, { ...words, open: true }), ['Without blocks, Ben takes 2 damage, 20 → 18 life.', 'A block could kill Bear.'].slice(0, seen.at_risk.length + 1))
  assert.equal(quiet.state.revision, revision)
  quiet.unplan()
  assert.deepEqual([quiet.combat.length, quiet.canFight, quiet.skipOption.choice, quiet.fightAhead], [0, true, 'done', null])
  plan(quiet, 'Bear', null)
  quiet.toggleFight(quiet.planned[0])
  assert.equal(quiet.combat.length, 0)
  quiet.settings.fullControl = true
  await quiet.fight()
  assert.deepEqual([quiet.state.view.combat.length, quiet.fightAsked], [0, null])

  // Somebody has to attack, and the plan leaves them at home.
  const bound = await until('declare_attackers', ['Bear', 'Brute'], ['Wall'], t => inPlay(t, 'Bear') && inPlay(t, 'Brute') > 1)
  const brutes = Array(inPlay(bound, 'Brute')).fill(null)
  assert(!bound.canFight)
  plan(bound, 'Bear', null)
  await bound.fight()
  assert.equal(bound.error, 'Somebody else has to attack as well')
  assert(!bound.canFight)
  plan(bound, 'Brute', ...brutes)
  await bound.fight()
  assert.deepEqual([bound.error, attackers(bound, 'Bear').length, attackers(bound, 'Brute').length], [null, 1, brutes.length])

  // There is not enough mana for everybody.
  const toll = await until('declare_attackers', ['Bear', 'Forest'], ['Toll'], t => inPlay(t, 'Bear') > inPlay(t, 'Forest'))
  toll.pickAll()
  const picked = toll.planned.length
  await toll.fight()
  const went = attackers(toll, 'Bear').length
  assert(picked > went && went, `${went} of ${picked}`)
  assert.match(toll.log.join('\n'), /Bear could not attack as well/)

  // Blocks: two that can only block together, one that can block twice, and one blocker too many.
  const four = t => ['Sneak', 'Tiger', 'Giant'].every(name => attackers(t, name).length) && inPlay(t, 'Bear') > 3 && inPlay(t, 'Guard')
  const block = await until('declare_blockers', ['Bear', 'Guard'], ['Sneak', 'Tiger', 'Giant'], four)
  const [sneak, tiger, giant] = ['Sneak', 'Tiger', 'Giant'].map(name => attackers(block, name)[0])
  const before = block.state.revision
  const foreseen = async () => foretold(await block.foresee(block.fightAhead), { view: block.state.view, names: block.state.names, you: 0, nameOf: id => nameOf(block, id) })
  const hurt = fight => Number(/^You take (\d+) damage/.exec(fight[0])[1])
  const unblocked = hurt(await foreseen())
  plan(block, 'Bear', tiger)
  const fight = await foreseen()
  assert.equal(hurt(fight), unblocked - 1)
  assert(fight.some(line => /^Ben loses Tiger\.$/.test(line)) && !fight.some(line => /^You lose/.test(line)), fight.join(' '))
  plan(block, 'Bear', giant)
  assert.equal(block.planned.length, 2)
  // It takes three to block this one, so there is nothing to foresee yet.
  assert.equal(await block.foresee(block.fightAhead), null)
  block.unplan(true)
  assert.deepEqual([block.planned, hurt(await foreseen())], [[], unblocked])
  plan(block, 'Bear', sneak)
  await block.fight()
  assert.equal(block.error, 'Sneak can only be blocked by two or more creatures together')
  assert.equal(block.state.revision, before)
  plan(block, 'Bear', tiger, sneak, tiger)
  await block.fight()
  assert.equal(block.error, "Tiger can't be blocked by more than one creature")
  block.toggleFight(block.planned.at(-1))
  plan(block, 'Guard', giant)
  await block.fight()
  assert.equal(block.error, 'Giant can only be blocked by three or more creatures together')
  assert.equal(block.state.revision, before)
  plan(block, 'Bear', giant, giant)
  const blocked = id => block.state.view.combat.find(a => a.attacker === id).blockers.length
  await block.fight()
  assert.deepEqual([sneak, tiger, giant].map(blocked), [2, 1, 3])
  // The one that can block twice is asked about it, once.
  assert.equal(block.error, 'Guard can block one more attacker, if you like')
  assert(block.fightAsked)
  await block.fight()
  assert.deepEqual([block.error, block.fightAsked], [null, null])

  // The engine wants to hear of both who block this one before it hears of anybody else.
  const mixed = await until('declare_blockers', ['Bear'], ['Sneak', 'Tiger'], t => attackers(t, 'Sneak').length && attackers(t, 'Tiger').length && inPlay(t, 'Bear') > 2)
  const [sly, other] = ['Sneak', 'Tiger'].map(name => attackers(mixed, name)[0])
  plan(mixed, 'Bear', sly, other, sly)
  await mixed.fight()
  const on = id => mixed.state.view.combat.find(a => a.attacker === id).blockers.length
  assert.deepEqual([mixed.error, mixed.fightAsked, on(sly), on(other)], [null, null, 2, 1])

  // The page can't know before either who can block twice. It says so once.
  const twice = await until('declare_blockers', ['Guard'], ['Bear'], t => t.state.view.combat.length > 2)
  const [one, two] = attackers(twice, 'Bear')
  plan(twice, 'Guard', one)
  await twice.fight()
  assert.equal(twice.error, 'Guard can block one more attacker, if you like')
  twice.toggleFight(twice.state.decision.options.find(o => o.choice.block?.attacker === two && twice.state.view.combat[0].blockers.includes(o.choice.block.blocker)))
  await twice.fight()
  assert.deepEqual([twice.error, twice.fightAsked, ...twice.state.view.combat.map(a => a.blockers.length)].slice(0, 5), [null, null, 1, 1, 0])
}

// What the engine foresees, in words.
{
  const view = { players: [{ id: 0, life: 20, poison: 0 }, { id: 1, life: 3, poison: 2 }], battlefield: [[7, 0], [8, 1], [9, 1]].map(([id, controller]) => ({ id, now: { controller } })) }
  const tell = (fight, more) => foretold(fight, { view, names: ['Ann', 'Ben'], you: 0, nameOf: id => ({ 7: 'Bear', 8: 'Wolf', 9: 'Wolf' })[id], ...more }).join(' ')
  assert.equal(tell({}), 'Nothing dies, and nobody loses life.')
  assert.equal(tell({}, { open: true }), 'Without blocks, nothing dies, and nobody loses life.')
  assert.equal(tell({ gone: [7, 8, 9], players: [{ player: 1, damage: 5, life: -2, poison: 2, lost: true }] }),
    'Ben takes 5 damage, 3 → -2 life, and loses the game. You lose Bear. Ben loses Wolf ×2.')
  assert.equal(tell({ may_go: [8], unsure: true, players: [{ player: 0, damage: 0, life: 24, poison: 0 }] }, { open: true }),
    'Without blocks, you go from 20 → 24 life. Wolf may die. A trigger may still change this.')
  assert.equal(tell({ players: [{ player: 1, damage: 2, life: 3, poison: 4 }] }, { you: null }), 'Ben takes 2 damage, 2 → 4 poison.')
}

// Everybody at one of several opponents, and a row of equal triggers that resolve one after the other.
{
  engine.useCards(JSON.stringify([
    creature('Nurse', 1, 1, { cost: '{0}', abilities: [{ triggered: { when: { enters: { type: 'creature' } }, do: { effects: [{ gain_life: { amount: 1 } }] } } }] }),
    { ...land('Forest'), supertypes: ['basic'], subtypes: ['Forest'] },
  ]))
  const deck = { main: [['Nurse', 40]] }
  const idle = { main: [['Forest', 40]] }
  const seats = [{ name: 'Ann', deck }, { name: 'Ben', deck: idle, bot: 'rules' }, { name: 'Cat', deck: idle, bot: 'rules' }]
  const table = new Table(engine, { format: 'open', seed: 4, first_player: 0, seats }, { ...defaults, delay: 0, fullControl: true }, () => {})
  await table.run()
  const does = name => table.state.decision.options.find(o => choiceOf(o)[0] === name)
  const life = () => table.state.view.players[0].life
  while (table.inARow.length < 4) await table.choose(does('cast') && !table.state.view.stack.length ? does('cast') : does('keep') ?? does('pass') ?? table.state.decision.options[0])
  const [row, before] = [table.inARow.length, life()]
  await table.resolveAll()
  assert.deepEqual([table.state.view.stack.length, life(), table.letting.size], [0, before + row, 0])
  assert.equal(table.resolveAll(), undefined)
  while (!table.allAt.length) await table.choose(does('pass') ?? table.state.decision.options[0])
  assert.deepEqual(table.allAt.map(a => a.player), [1, 2])
  const all = table.allAt[0].options.length
  const aims = () => table.planned.map(o => o.choice.attack.defender.player)
  table.toggleFight(table.allAt[1].options[0])
  table.pickAll(table.allAt[0].options)
  assert.deepEqual([aims(), table.allAt.map(a => a.player)], [Array(all).fill(1), [2]])
  table.unplan()
  assert.equal(aims().length, all - 1)
  table.pickAll(table.allAt[1].options)
  assert.deepEqual(aims(), Array(all).fill(2))
  await table.fight()
  assert.equal(table.state.view.combat.length, all)
  // What is on the way without a plan can be foreseen, too.
  assert.deepEqual(table.fightAhead, {})
  const { players: [cat] } = await table.foresee(table.fightAhead)
  // The engine does not look ahead from the middle of a spell, or while triggers wait for their order.
  const { state } = table
  table.state = { ...state, decision: { ...state.decision, kind: 'order_triggers' } }
  assert.equal(table.fightAhead, null)
  table.state = state
  assert.deepEqual([cat.player, cat.damage, cat.life], [2, all, 20 - all])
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

// Matches of several games, with sideboarding in between.
{
  engine.useCards()
  const list = '36 Forest\n24 Timber Bear\n\nSideboard\n4 Trampling Boar\n2 Forest'
  const deck = JSON.parse(engine.parseDeck(list))
  const seats = [{ name: 'Ann', deck }, { name: 'Ben', deck, bot: 'rules' }]
  const setup = { format: 'open', seed: 3, best_of: 3, seats }
  const open = (more = {}, record = null, guests = {}) => new Table(engine, { ...setup, ...more }, { ...defaults, delay: 0, hits: false }, () => {}, guests, record)
  /** Plays the game to its end and says who won it. */
  const finish = async table => {
    const { game } = table.match
    for (let i = 0; !table.ending; i++) {
      assert(i < 3000 && table.match.game === game)
      const { options } = table.state.decision
      await table.choose(options.find(o => o.choice.play_land) ?? options[i % 3] ?? options[0])
      assert.equal(table.error, null)
    }
    return table.state.view.result.won
  }

  const table = open()
  await table.run()
  assert.deepEqual([table.match.game, table.match.wins, table.between, table.nextIsMine, table.ending], [1, [0, 0], null, false, null])
  assert.equal(table.log[0], '--- Game 1 ---')
  const first = await finish(table)
  const you = won => (won === 0 ? 'You' : 'Ben')
  const s = won => (won === 0 ? '' : 's')
  assert.equal(table.ending.title, `${you(first)} win${s(first)} game 1${first ? '' : '!'}`)
  assert(table.ending.why.endsWith(`${you(first)} lead${s(first)} 1 to 0 in the best of three. ${you(1 - first)} choose${s(1 - first)} who begins game 2.`), table.ending.why)
  assert.deepEqual([table.ending.next, table.ending.over, table.nextIsMine, table.myTurnToChoose], [true, true, true, false])
  assert.equal(table.skipOption, undefined)

  // The window for it, without a page.
  const side = new Sideboarding(table.between, name => JSON.parse(engine.card(name)))
  assert(side.possible && !side.changed)
  assert.deepEqual(side.rows('main').map(g => [g.label, ...g.cards.map(c => [c.name, c.n, c.by])]), [['Creatures', ['Timber Bear', 24, 0]], ['Lands', ['Forest', 36, 0]]])
  for (let i = 0; i < 4; i++) assert(side.move('Trampling Boar', 'sideboard'))
  assert(!side.move('Trampling Boar', 'sideboard'))
  side.move('Timber Bear', 'main')
  assert(side.changed)
  assert.deepEqual([side.size('main'), side.size('sideboard')], [63, 3])
  assert.deepEqual(side.rows('sideboard').flatMap(g => g.cards.map(c => [c.name, c.n, c.by])).sort(), [['Forest', 2, 0], ['Timber Bear', 1, 1], ['Trampling Boar', 0, -4]])
  assert.deepEqual(side.deck, { main: [['Forest', 36], ['Timber Bear', 23], ['Trampling Boar', 4]], sideboard: [['Forest', 2], ['Timber Bear', 1]] })

  // What the rules don't allow changes nothing.
  await table.nextGame({ main: [['Forest', 60]], sideboard: [] })
  assert(table.error)
  assert.deepEqual([table.match.game, table.nextIsMine], [1, true])

  // The player can go away here and come back later.
  const later = open({}, table.game.record())
  await later.run()
  assert.deepEqual([later.ending.title, later.nextIsMine, later.match], [table.ending.title, true, table.match])

  await later.nextGame(side.deck)
  assert.equal(later.error, null)
  assert.deepEqual([later.match.game, later.ending, later.between, later.onward], [2, null, null, false])
  assert(later.log.includes('--- Game 2 ---'))
  assert.equal(later.state.view.players[0].sideboard_size, 3)
  const kind = kindOf(later.state.decision)[0]
  // The loser says who begins.
  assert.equal(kind === 'first_turn', first === 1)
  if (kind === 'first_turn') assert.deepEqual(later.state.decision.options.map(o => o.choice), [{ player: 0 }, { player: 1 }])
  const second = await finish(later)
  if (second !== first) {
    assert(later.ending.why.includes('It is 1 to 1 in the best of three.'))
    // Another game with the deck as it is now.
    await later.nextGame()
    assert.equal(later.state.view.players[0].sideboard_size, 3)
    await finish(later)
  }
  const { result, wins } = later.match
  assert.equal(Math.max(...wins), 2)
  assert.deepEqual([later.ending.head, later.ending.title, later.ending.next], ['The match is over', `${you(result.won)} win${s(result.won)} the match${result.won ? '' : '!'}`, false])
  assert(later.ending.why.endsWith(`${you(result.won)} won 2 to ${Math.min(...wins)}.`), later.ending.why)
  assert(!later.nextIsMine)

  // Giving up a game, and the match.
  const short = open()
  await short.run()
  await short.concede()
  assert.deepEqual([short.match.wins, short.match.result, short.nextIsMine], [[0, 1], null, true])
  await short.nextGame()
  assert.equal(kindOf(short.state.decision)[0], 'first_turn')
  await short.concedeMatch()
  assert.deepEqual([short.match.result, short.ending.title], [{ won: 1 }, 'Ben wins the match'])
  const between = open()
  await between.run()
  await between.concede()
  await between.concedeMatch()
  assert.deepEqual([between.ending.why, between.ending.next], ['You gave up the match.', false])

  // Whoever watches says when the next game begins. Guests are only asked within a game.
  const asked = []
  const guest = { choose: async update => { assert(update.decision); asked.push(update.match.game); return null } }
  const watched = open({ seats: seats.map(s => ({ ...s, bot: 'rules' })) }, null, { 1: guest })
  await watched.run()
  for (let game = 1; !watched.match.result; game++) {
    assert.deepEqual([watched.match.game, watched.nextIsMine], [game, true])
    await watched.nextGame()
    assert(watched.ending)
  }
  assert(asked.includes(2))

  // A single game is as it always was.
  const single = open({ best_of: 1 })
  await single.run()
  await single.concede()
  assert.deepEqual([single.match, single.between, single.nextIsMine, single.ending.head], [null, null, false, 'The game is over'])

  // Lists with a sideboard, as the search for cards changes them.
  assert.deepEqual([cardsIn(list, 'Forest'), cardsIn(list, 'Forest', 'deck'), cardsIn(list, 'Forest', 'sideboard')], [38, 36, 2])
  assert.equal(withCard(list, 'Forest', -1, 'sideboard'), list.replace('2 Forest', '1 Forest'))
  assert.equal(withCard(list, 'Timber Bear', -1, 'sideboard'), list)
  assert.equal(withCard(list, 'Trampling Boar', -1), list)
  assert.equal(withCard(list, 'Timber Bear', 1, 'sideboard'), `${list}\n1 Timber Bear`)
  assert.equal(withCard('4 Shock', 'Opt', 4, 'sideboard'), '4 Shock\n\nSideboard\n4 Opt')
  assert.deepEqual(JSON.parse(engine.parseDeck(withCard('4 Forest', 'Timber Bear', 4, 'sideboard'))).sideboard, [['Timber Bear', 4]])
  // Basic lands from outside, in Limited.
  const limited = new Sideboarding({ deck: { main: [['Forest', 1]] }, original: { main: [['Forest', 1]] }, free_cards: ['Forest', 'Plains'] })
  assert(limited.possible)
  limited.add('Plains')
  assert.deepEqual(limited.rows('sideboard'), [])
  limited.move('Plains', 'main')
  assert.deepEqual(limited.deck, { main: [['Forest', 1]], sideboard: [] })
}

assert(fought.attack > 10 && fought.block > 10, json(fought))
// A whole draft with each set, and a best of three with the decks.
engine.useCards(await packs.real.load())
engine.useFormats(...await packs.real.formats())
for (const [code, { load }] of Object.entries(packs.real.sets)) {
  const cardOf = name => JSON.parse(engine.card(name))
  const text = await load()
  let draft = new Drafting(engine, { set: text, names: ['Ann', 'Bot 1', 'Bot 2', 'Bot 3'], seed: '18446744073709551615' })
  const size = draft.state.pack.length
  for (let taken = 0; draft.state.stage === 'picking'; taken++) {
    assert.equal(draft.state.pool.length, taken)
    const card = taken % 5 ? draft.advice : 0
    const { name } = draft.state.pack[card]
    draft.pick(card)
    assert.equal(draft.state.pool.at(-1).name, name)
    assert.throws(() => draft.pick(99), Error)
    // The page is loaded again in the middle.
    if (taken === size + 3) draft = new Drafting(engine, { kept: JSON.parse(json(draft.keep())) })
  }
  assert.equal(draft.state.pool.length, 3 * size)
  const side = draft.building(cardOf)
  const all = side.size('sideboard')
  assert.equal(side.size('main'), 0)
  assert(!addLands(side, cardOf), 'there is nothing that needs lands')
  for (const [name, n] of side.deck.sideboard.filter(([name]) => cardOf(name).cost?.includes('G')).slice(0, 9)) for (let i = 0; i < n; i++) side.move(name, 'sideboard')
  assert(addLands(side, cardOf) && addLands(side, cardOf))
  assert.equal(side.size('main'), 40)
  assert(side.now.main.get('Forest') > 8)
  const taken = [...side.now.main].reduce((n, [name, m]) => n + (side.free.includes(name) ? 0 : m), 0)
  assert.equal(taken + side.size('sideboard'), all)
  assert.equal(curve(side.deck.main, cardOf).reduce((a, b) => a + b), taken)
  assert(symbolsIn([['Forest', 9]], cardOf).G === 0)
  assert.throws(() => draft.play({ main: [['Forest', 39]] }), /40/)
  draft.take(side, draft.suggestion)
  assert.equal(side.size('main'), 40)
  // A deck that is not ready yet is kept, too.
  side.move(side.deck.main[0][0], 'main')
  draft.unfinished = side.deck
  const { id } = draft
  draft = new Drafting(engine, { kept: JSON.parse(json(draft.keep())) })
  assert.equal(draft.id, id)
  assert.deepEqual(draft.building(cardOf).deck, side.deck)
  draft.take(side, draft.suggestion)
  draft.play(side.deck)
  assert.equal(draft.unfinished, null)
  assert.equal(draft.state.stage, 'done')
  assert.deepEqual(draft.building(cardOf).now.main, side.now.main)
  draft.games[2] = 'won'
  draft = new Drafting(engine, { kept: JSON.parse(json(draft.keep())) })
  assert.deepEqual(draft.others.map(o => o.result), [undefined, 'won', undefined], code)
  const setup = draft.setup(2, { seed: '7', bot: 'rules', best_of: 3 })
  const match = new Table(engine, { ...setup, seats: setup.seats.map(s => ({ ...s, bot: 'rules' })) }, { ...defaults, delay: 0 }, () => {})
  await match.run()
  while (!match.match.result) await match.nextGame()
}

console.log(`ok: ${asked} choices, ${fought.attack} attacks and ${fought.block} blocks`)
