// The start screen, and the wiring between engine, game and view.
import init, * as engine from './engine/crates/wasm/pkg/rules_wasm.js'
import { CardSearch } from './card-search.js'
import { credits } from './credits.js'
import { DeckField } from './deck-field.js'
import { formatInWords, readList, readyDecks, withCards } from './decks.js'
import { Drafting } from './draft.js'
import { DraftPage } from './draft-page.js'
import { defaults, definitionOf, steps, Table } from './game.js'
import { goodStart, Guide } from './guide.js'
import { waitFor } from './loading.js'
import { connect, invitation, joinScreen, waysBack } from './lobby.js'
import { officialSymbols } from './mana.js'
import { rememberedSeat } from './online.js'
import { OnlinePage } from './online-page.js'
import { packs } from './packs/index.js'
import { loadPictures } from './pictures.js'
import { keptSeats } from './seats.js'
import { save, saved, tabStorage } from './storage.js'
import { ask, h, pictureKey, View } from './view.js'

const root = document.getElementById('app')
const settings = savedSettings()
/** What the menu calls the engine's own bots. */
const botNames = { rules: 'the normal bot', random: 'an easy bot, which plays at random' }
let packId = packs[saved('start')?.pack] ? saved('start').pack : Object.keys(packs)[0]
let players = {}
/** Resolves when the engine is loaded. */
let ready

/** What the player chose in earlier games. Full control is off at the beginning of each. */
function savedSettings() {
  const old = saved('settings') ?? {}
  const same = Object.keys(defaults).filter(key => typeof old[key] === typeof defaults[key])
  const marked = old.stopAt ?? saved('stops')
  const known = list => steps.filter(s => Array.isArray(list) && list.includes(s))
  return {
    ...defaults, ...Object.fromEntries(same.map(key => [key, old[key]])),
    stopAt: { mine: known(marked?.mine), theirs: known(marked?.theirs) }, fullControl: false,
  }
}

/** How a game with explanations asks. */
const usual = Object.fromEntries(['stops', 'stopAt', 'endTurn', 'hits', 'autoPay', 'explain', 'panel'].map(key => [key, defaults[key]]))

const saveSettings = () => save('settings', { ...settings, fullControl: false })

/** The buttons that change between the two start screens. */
const modes = now => h('nav.modes', { 'aria-label': 'How to play' }, [
  ['alone', 'Play against bots', aloneScreen], ['draft', 'Draft', () => draftScreen()], ['together', 'Play with others', () => togetherScreen()],
].filter(([id]) => id !== 'draft' || draftSets().length).map(([id, label, show]) => h('button', {
  type: 'button', ...(id === now && { 'aria-current': 'page' }),
  onclick: async () => {
    await show()
    root.querySelector('.modes [aria-current]')?.focus()
  },
}, label)))

async function aloneScreen() {
  if (await loaded('alone')) await startScreen()
}

/** Whether the engine is there. Otherwise it says so below the buttons for the start screens. */
async function loaded(now) {
  try {
    await ready
    return true
  } catch (e) {
    root.replaceChildren(h('div.start', {}, modes(now),
      h('p', {}, typeof DecompressionStream === 'undefined'
        ? 'This browser is too old for the game. One from 2023 or later can play it.'
        : `The rules engine did not load (${e.message}). Build it with engine/crates/wasm/build.sh web and open this page through a web server; see README.md.`)))
    return false
  }
}

async function startScreen() {
  const pack = packs[packId]
  officialSymbols(Boolean(pack.pictures))
  const pick = (name, options, selected, props = {}) =>
    h('select', { name, ...props }, options.map(([value, label]) => h('option', { value, selected: value === selected }, label)))
  const cards = h('label', {}, 'Cards ', pick('pack', Object.entries(packs).map(([id, p]) => [id, p.name]), packId, {
    onchange: async e => {
      packId = e.target.value
      save('start', { ...saved('start'), pack: packId })
      await startScreen()
      root.querySelector('.start [name=pack]')?.focus()
    },
  }))
  const top = [h('h1', {}, 'OpenMagic Stack'), modes('alone'),
    h('p', {}, 'Choose a deck for yourself and one for your opponents. The game knows all the rules.')]
  const note = h('p', { role: 'status' }, 'Loading the cards…')
  const waiting = h('div.start', {}, ...top, cards, note)
  root.replaceChildren(waiting)

  // The formats and the ready-made decks come with the cards.
  const decksOf = new Map()
  const load = async format => {
    if (!decksOf.has(format)) decksOf.set(format, await readyDecks(pack, format))
  }
  // What the player chose the last time.
  const last = saved('start') ?? {}
  let formats, chosen
  try {
    formats = await withCards(pack, () => JSON.parse(engine.formats()))
    chosen = formats.find(f => f.id === last.format) ?? formats.find(f => f.id === 'sixty_card')
    await load(chosen.id)
  } catch (e) {
    note.textContent = `The cards did not load (${e.message}).`
    return
  }
  // The player can have gone somewhere else meanwhile.
  if (!waiting.isConnected) return

  const read = text => readList(pack, text, chosen.id)
  const find = deck => new CardSearch({ pack, formats, format: chosen.id, deck }).open()
  const fields = [['Your deck', 'mine'], ["The bot's deck", 'theirs']].map(([label, name]) =>
    new DeckField({ label, name, rows: 12, read, find, own: last[`${name}-list`], leader: last[`${name}-leader`], any: name === 'theirs' && {
      label: 'Something different each time', text: 'One of the ready-made decks. Several opponents get different ones.',
    } }))
  const [mine, theirs] = fields
  const deckFields = fields.map(d => h('fieldset', {}, h('legend', {}, d.label), d.select, d.list, d.finder, d.led, d.told))
  const opponents = h('select', { name: 'opponents' })
  const inWords = h('p.small', { role: 'status' })
  const length = h('label', {}, 'Match ', pick('best_of', [['1', 'one game'], ['3', 'best of three']], '1',
    { title: 'Of several games, whoever wins most of them wins the match. Between them, you can exchange cards with your sideboard' }))
  /** Matches are for two players, and formats with commanders have no sideboards. */
  const showLength = () => { length.hidden = chosen.commander || opponents.value !== '1' }
  opponents.onchange = showLength
  const showFormat = () => {
    inWords.textContent = `${formatInWords(chosen)}.`
    const decks = decksOf.get(chosen.id)
    // A list of their own stays, and so does a deck that this format has, too.
    for (const [i, field] of fields.entries()) field.offer(decks, field.decks.length ? field.choice : last[field.name], i)
    const { value } = opponents
    const most = Math.min(3, chosen.max_players - 1)
    opponents.replaceChildren(...Array.from({ length: most }, (_, i) => h('option', { value: i + 1 }, `${i + 1}`)))
    opponents.value = Math.min(value || 1, most)
    showLength()
  }
  const format = pick('format', formats.map(f => [f.id, f.name]), chosen.id, {
    onchange: async () => {
      const wanted = format.value
      await load(wanted)
      if (format.value !== wanted) return
      chosen = formats.find(f => f.id === wanted)
      showFormat()
      remember()
    },
  })
  showFormat()

  const more = h('details.more', { open: last.who === 'bot' || Boolean(last.first) }, h('summary', {}, 'More choices'),
    h('div.fields', {},
      h('label', {}, 'Your seat ', pick('who', [['me', 'I play'], ['bot', 'A bot plays, I watch']])),
      h('label', {}, 'Who begins ', pick('first', [['', 'by chance'], ['me', 'I do'], ['other', 'an opponent']])),
      h('label', {}, 'Shuffle number ', h('input', { name: 'seed', inputMode: 'numeric', placeholder: 'by chance', size: 12 }))),
    h('p.small', {}, 'The same number and the same decks give the same game again, for example to show somebody a mistake.'))
  const start = h('button.main', { type: 'button', onclick: () => begin(new FormData(form)) }, 'Start game')
  // Previews in other apps often forbid sending forms, so the button does it all.
  const form = h('form.start', { onsubmit: e => e.preventDefault() }, ...top, waysBack(keptSeats().filter(s => s.playing), backTo), keptGame(), keptDraftBox(), firstGame(),
    h('div.rules', {}, h('div.fields', {}, cards, h('label', {}, 'Format ', format)), inWords),
    h('div.decks', {}, deckFields),
    h('div.fields', {},
      h('label', {}, 'Your name ', h('input', { name: 'name', value: 'Player', size: 10, maxLength: 30 })),
      h('label', {}, 'Opponents ', opponents), length,
      h('label', {}, 'Played by ', pick('bot', [
        ...JSON.parse(engine.bots()).map(id => [id, botNames[id] ?? id]), ...Object.entries(players).map(([id, p]) => [id, p.name]),
      ]))),
    more,
    h('p.problem', { role: 'alert' }),
    start,
    credits(pack))
  for (const name of ['name', 'who', 'first', 'opponents', 'best_of', 'bot']) {
    const field = form.elements[name]
    if (field.options ? [...field.options].some(o => o.value === last[name]) : last[name]) field.value = last[name]
  }
  showLength()
  form.addEventListener('change', remember)
  root.replaceChildren(form)

  function remember() {
    const choices = Object.fromEntries(new FormData(form))
    delete choices.seed
    for (const { name, known, any, choice } of fields) {
      choices[name] = choice
      if (!known && !any) continue
      delete choices[`${name}-list`]
      delete choices[`${name}-leader`]
    }
    save('start', choices)
  }

  async function begin(data) {
    form.querySelector('.problem').textContent = ''
    remember()
    start.disabled = true
    start.textContent = 'Loading cards…'
    try {
      const seed = data.get('seed').trim() || byChance()
      if (!/^\d+$/.test(seed)) throw new Error('The shuffle number must be a whole number.')
      const format = chosen.id
      const check = (list, owner) => withCards(pack, () => {
        const parsed = engine.parseDeck(list)
        const problems = JSON.parse(engine.checkDeck(format, parsed))
        if (problems.length) throw new Error(`${owner}: ${problems.map(p => p.message).join('; ')}`)
        return JSON.parse(parsed)
      })
      const listOf = async (field, owner) => (await field.take().catch(e => { throw new Error(`${owner}: ${e.message}`) })).list
      const ours = await check(await listOf(mine, 'Your deck'), 'Your deck')
      const player = players[data.get('bot')]
      const bot = player ? JSON.parse(engine.bots())[0] : data.get('bot')
      const called = player ? 'AI' : 'Bot'
      const count = Number(data.get('opponents'))
      const me = data.get('who') === 'bot' ? { name: called, bot } : { name: data.get('name').trim() || 'Player' }
      const { any, decks } = theirs
      const other = any ? null : await listOf(theirs, "The bot's deck")
      const from = decks.filter(d => d !== mine.known)
      const best_of = length.hidden ? 1 : Number(data.get('best_of'))
      const first = { me: 0, other: 1 + Number(BigInt(seed) % BigInt(count)) }[data.get('first')]
      /** A game with this shuffle number, which chooses the decks by chance, too. */
      const deal = async seed => {
        const lists = any ? someOf(from, count, seed).map(d => d.list) : Array(count).fill(other)
        const others = []
        for (const [i, list] of lists.entries()) {
          others.push({ name: count > 1 || me.bot ? `${called} ${i + 1}` : called, deck: await check(list, "The bot's deck"), bot })
        }
        return { format, seed, seats: [{ ...me, deck: ours }, ...others], first_player: first, best_of }
      }
      await play(await deal(seed), packId, player && data.get('bot'), null, null, any && deal)
    } catch (e) {
      form.querySelector('.problem').textContent = e.message
      start.disabled = false
      start.textContent = 'Start game'
    }
  }
}

const byChance = () => String(crypto.getRandomValues(new Uint32Array(1))[0])

/** So many of these, different ones as long as there are enough. `seed` decides, as a text with digits. */
function someOf(all, count, seed) {
  let left = BigInt(seed)
  let rest = []
  return Array.from({ length: count }, () => {
    if (!rest.length) rest = [...all]
    const size = BigInt(rest.length)
    const [one] = rest.splice(Number(left % size), 1)
    left /= size
    return one
  })
}

/** The words in a text that the engine can explain. None before it is loaded, as in a game on a server. */
function explain(text) {
  try {
    return JSON.parse(engine.termsIn(text))
  } catch {
    return []
  }
}

/** What the view needs to know about the cards. The pictures come later. */
function findLooks(pack) {
  // Card numbers in the engine's messages are positions in this list.
  const names = JSON.parse(engine.cardNames())
  const known = new Map()
  const definition = number => definitionOf(number, front => {
    if (!known.has(front)) known.set(front, JSON.parse(engine.card(names[front])))
    return known.get(front)
  })
  const byName = new Map()
  const named = name => {
    if (!byName.has(name)) byName.set(name, names.includes(name) ? JSON.parse(engine.card(name)) : null)
    return byName.get(name)
  }
  return { definition, named, explain, credit: pack.credit, pictures: new Map() }
}

/** The cards in these decks and the tokens that they can make, as `loadPictures` takes them, in the order of the decks. */
function comingUp({ pictures }, decks) {
  if (!pictures) return { cards: [], tokens: [] }
  const { printings = {} } = pictures
  const all = new Set(JSON.parse(engine.cardNames()))
  const inDecks = new Set(decks.flatMap(d => [...d.commanders ?? [], ...[...d.main, ...d.sideboard ?? []].map(([name]) => name)]))
  // Grows while it is read, because tokens can make other tokens.
  const made = new Map([...inDecks].map(name => [name, JSON.parse(engine.card(name))]))
  for (const card of made.values()) {
    for (const token of tokensOf(card)) if (all.has(token) && !made.has(token)) made.set(token, JSON.parse(engine.card(token)))
  }
  const [cards, tokens] = [[...made].filter(([name]) => inDecks.has(name)), [...made].filter(([name]) => !inDecks.has(name))]
  return {
    cards: cards.map(([name, card]) => ({ key: pictureKey({ name }), name, set: printings[name], faces: card.faces?.map(f => f.name), definition: card })),
    tokens: tokens.map(([, card]) => ({ key: pictureKey(card), card })),
  }
}

/** The tokens that a card can make. */
const tokensOf = card => [...JSON.stringify(card).matchAll(/"token":"([^"]+)"/g)].map(([, name]) => name)

/** The way into a game that explains itself, or null if no pack has decks for it. */
function firstGame() {
  const found = Object.entries(packs).find(([, p]) => p.first)
  if (!found) return null
  const [id, pack] = found
  const problem = h('p.problem', { role: 'alert' })
  const go = h('button', { type: 'button', onclick: begin }, 'Play a first game with help')
  return h('section.kept.help', { 'aria-label': 'For new players' },
    h('p', {}, h('strong', {}, 'New to this game?'), ' Play against an easy deck. Every step is explained when it comes up.'),
    problem, h('div.buttons', {}, go))

  async function begin() {
    problem.textContent = ''
    go.disabled = true
    go.textContent = 'Loading cards…'
    try {
      const setup = await withCards(pack, () => {
        const [mine, theirs] = [pack.first.mine, pack.first.theirs].map(list => JSON.parse(engine.parseDeck(list)))
        const name = saved('start')?.name?.trim() || 'Player'
        const setup = { format: 'open', seats: [{ name, deck: mine }, { name: 'Robin', deck: theirs, bot: JSON.parse(engine.bots())[0] }] }
        return { ...setup, seed: goodStart(engine, setup) }
      })
      await play(setup, id, undefined, null, [])
    } catch (e) {
      problem.textContent = e.message
      go.disabled = false
      go.textContent = 'Play a first game with help'
    }
  }
}

/** The game that the player has not finished, with a button to go on, or null. */
function keptGame() {
  const game = saved('game')
  let record
  try {
    record = JSON.parse(game.record)
  } catch {
    return null
  }
  if (!packs[game.pack]) return null
  const { setup: { seats, best_of }, summary: { turn, players: counts, wins, result } } = record
  const list = names => new Intl.ListFormat('en').format(names)
  const bots = seats.filter(s => s.bot).map(s => s.name)
  const mine = !seats[0].bot
  const what = best_of > 1 ? 'match' : 'game'
  const score = !wins ? '' : mine ? `You won ${wins[0]} and lost ${wins[1]} so far. ` : `It is ${wins.join(' to ')}. `
  // Between two games of a match, the last one doesn't matter any more.
  const at = result ? 'The next game has not begun. Last' : `Turn ${turn}, ${mine ? `you have ${counts[0].life} life, ` : ''}last`
  const when = new Date(game.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
  const problem = h('p.problem', { role: 'alert' })
  const go = h('button.main', { type: 'button', onclick: goOn }, 'Go on')
  const box = h('section.kept', { 'aria-label': 'Your last game' },
    h('p', {}, h('strong', {}, mine ? `Your ${what} against ${list(bots)} is not over.` : `The ${what} of ${list(bots)} is not over.`),
      ` ${score}${at} played ${when}. A new game takes its place.`),
    problem,
    h('div.buttons', {}, go, h('button.quiet', { type: 'button', onclick: () => { save('game', null); box.remove() } }, 'Delete it')))
  return box

  async function goOn() {
    problem.textContent = ''
    go.disabled = true
    go.textContent = 'Loading cards…'
    try {
      await resume(game)
    } catch (e) {
      problem.textContent = e.message
      go.textContent = 'Go on'
      go.disabled = false
    }
  }
}

/** Goes on with a game as the browser keeps it. */
async function resume({ pack, guest, record, lessons, rival }) {
  try {
    await play(JSON.parse(record).setup, pack, guest, record, lessons, null, rival)
  } catch (e) {
    console.warn('The game does not go on:', e)
    throw e.refused ? new Error('This game was played with another version of the rules, so it can\'t go on with this one.') : e
  }
}

/**
 * Starts a game, or goes on with `record`, which has a setup of its own.
 * guest: the id of the player from outside the engine who plays instead of the bots, if any.
 * lessons: for a game that explains itself, what the player has read already, see guide.js.
 * deal(seed): gives the setup of another game like this one, if it should not have the same decks.
 * rival: for a game after a draft, {draft, seat}: which draft, and the seat there of the bot, to note who won.
 */
async function play(setup, pack, guest, record = null, lessons = null, deal = null, rival = null) {
  const { seats, seed } = setup
  const guests = {}
  const before = root.firstElementChild
  let looks
  let view
  officialSymbols(Boolean(packs[pack].pictures))
  try {
    await withCards(packs[pack], () => {})
    for (const [i, seat] of seats.entries()) if (guest && seat.bot) guests[i] = await players[guest].join({ seat: i, deck: seat.deck })
    const shown = await withCards(packs[pack], () => {
      looks = findLooks(packs[pack])
      // Bots keep their sideboards where they are.
      return comingUp(packs[pack], seats.map(s => (s.bot ? { ...s.deck, sideboard: [] } : s.deck)))
    })
    const start = await waitFor(tell => {
      const loading = loadPictures(shown, looks.pictures, (...far) => { tell(...far); view?.drawSoon() })
      loading.catch(e => {
        console.warn('Not all card pictures:', e)
        looks.failed = true
        view?.drawSoon()
      })
      return loading
    })
    // Nothing to tell: the player went back, or somewhere else.
    if (!start || before !== root.firstElementChild) throw new Error('')
  } catch (e) {
    for (const g of Object.values(guests)) g.close?.()
    throw e
  }
  let table
  let kept
  const guide = lessons && new Guide(lessons)
  // It asks at the usual moments, whatever the player set for other games.
  const rules = guide ? { ...settings, ...usual, fullControl: false } : settings
  /** Keeps the game in the browser for as long as the player can go on with it. */
  const keep = ({ state: { view, revision }, match, game, watching }) => {
    const result = match ? match.result : view.result
    if (result && rival) noteRival(rival, result)
    if (result || (!match && view.players[0].lost && !watching)) return save('game', null)
    if (kept === revision) return
    kept = revision
    save('game', { pack, guest, at: Date.now(), record: game.record(), ...(guide && { lessons: [...guide.seen] }), ...(rival && { rival }) })
  }
  const end = () => {
    table.close()
    save('game', null)
    view.destroy()
  }
  settings.fullControl = false
  view = new View(root, {
    looks,
    guide,
    onSettings: guide ? undefined : saveSettings,
    ...(rival && { next: 'Back to the draft' }),
    onLeave() {
      end()
      if (rival) draftScreen(rival.draft)
      else startScreen()
    },
    async onAgain() {
      end()
      try {
        // The setup of a kept game has it among the numbers of its format.
        const next = { format: setup.format, best_of: setup.best_of, seats, first_player: setup.first_player ?? setup.config?.first_player }
        const again = deal ? await deal(byChance()) : { ...next, seed: guide ? goodStart(engine, next) : byChance() }
        await play(again, pack, guest, null, guide && [...guide.seen], deal, rival)
      } catch (e) {
        await startScreen()
        const problem = root.querySelector('form > .problem')
        if (problem) problem.textContent = e.message
      }
    },
    onSave: () => saveRecord(view, table.game.record(), seed),
  })
  try {
    table = new Table(engine, setup, rules, t => { view.draw(t); keep(t) }, guests, record)
  } catch (e) {
    view.destroy()
    for (const g of Object.values(guests)) g.close?.()
    throw e
  }
  table.run()
}

/** Gives the player a file that replays a game. */
function saveRecord(view, record, name) {
  // Previews in other apps also forbid downloads.
  if (self !== top) return view.showText('Copy this record of the game', record)
  const url = URL.createObjectURL(new Blob([record], { type: 'application/json' }))
  h('a', { href: url, download: `game-${name}.json` }).click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// ---- Drafting ----

/** What can be drafted: [{pack, set, name}]. */
const draftSets = () => Object.entries(packs).flatMap(([pack, p]) => Object.entries(p.sets ?? {}).map(([set, { name }]) => ({ pack, set, name })))

/** The draft that the browser keeps: {pack, set, at} and what `Drafting.keep` gives, or null. */
function keptDraft() {
  const draft = saved('draft')
  return draft?.record && packs[draft.pack]?.sets?.[draft.set] ? draft : null
}

/** Remembers how a match against a bot of the kept draft ended. The last one counts. */
function noteRival({ draft: id, seat }, { won }) {
  const draft = keptDraft()
  // The player can have begun another draft meanwhile.
  if (draft?.id === id) save('draft', { ...draft, games: { ...draft.games, [seat]: won === undefined ? 'drawn' : won === 0 ? 'won' : 'lost' } })
}

/** Asks before the kept draft is lost. Resolves to whether nothing is in the way. */
const mayDrop = async (title, label) => !keptDraft() || Boolean(await ask(title, 'The one that you have is gone then, with its cards and decks.', [[label, true]]))

/** The kept draft, with a button to go on, or null. */
function keptDraftBox(...buttons) {
  const kept = keptDraft()
  if (!kept) return null
  const problem = h('p.problem', { role: 'alert' })
  const go = h('button.main', { type: 'button', onclick: goOn }, 'Go on')
  const when = new Date(kept.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
  return h('section.kept', { 'aria-label': 'Your last draft' },
    h('p', {}, h('strong', {}, `Your draft of ${packs[kept.pack].sets[kept.set].name}`), ` from ${when} is still here. A new draft takes its place.`),
    problem, h('div.buttons', {}, go, buttons))

  async function goOn() {
    problem.textContent = ''
    go.disabled = true
    go.textContent = 'Loading cards…'
    try {
      await openDraft(kept)
    } catch (e) {
      console.warn('The draft does not go on:', e)
      problem.textContent = e.message
      go.textContent = 'Go on'
      go.disabled = false
    }
  }
}

/** goOn: the id of a draft to show at once, if it is the one that is kept. */
async function draftScreen(goOn = null) {
  if (!await loaded('draft')) return
  const kept = keptDraft()
  if (goOn && kept?.id === goOn) return openDraft(kept).catch(e => { console.warn('The draft does not go on:', e); return draftScreen() })
  const sets = draftSets()
  const last = saved('draft-start') ?? {}
  const problem = h('p.problem', { role: 'alert' })
  const pick = (name, options, selected) => h('select', { name }, options.map(([value, label]) => h('option', { value, selected: String(value) === String(selected) }, label)))
  const set = pick('set', sets.map((s, i) => [i, s.name]), sets.findIndex(s => s.set === last.set))
  const bots = pick('bots', [7, 6, 5, 4, 3, 2, 1].map(n => [n, n]), last.bots ?? 7)
  const name = h('input', { name: 'name', value: last.name ?? saved('start')?.name ?? 'Player', size: 10, maxLength: 30 })
  const start = h('button.main', { type: 'button', onclick: begin }, 'Start the draft')
  const box = keptDraftBox(h('button.quiet', { type: 'button', onclick: remove }, 'Delete it'))
  root.replaceChildren(h('div.start', {}, h('h1', {}, 'OpenMagic Stack'), modes('draft'),
    h('p', {}, 'Everybody opens a pack of cards, takes one and passes the rest on, until all cards are taken. After three packs you build a deck of 40 cards out of yours, and play against the bots with what they took.'),
    box,
    h('div.fields', {}, h('label', {}, 'Cards from ', set), h('label', {}, 'Bots at the table ', bots), h('label', {}, 'Your name ', name)),
    problem, start, credits(packs[sets[0].pack])))

  async function remove() {
    if (!await mayDrop('Delete your draft?', 'Delete it')) return
    save('draft', null)
    box.remove()
  }

  async function begin() {
    if (!await mayDrop('Begin a new draft?', 'New draft')) return
    problem.textContent = ''
    start.disabled = true
    start.textContent = 'Loading cards…'
    try {
      const { pack, set: code } = sets[set.value]
      const called = name.value.trim() || 'Player'
      save('draft-start', { set: code, bots: Number(bots.value), name: called })
      const names = [called, ...Array.from({ length: Number(bots.value) }, (_, i) => `Bot ${i + 1}`)]
      await openDraft({ pack, set: code }, names)
    } catch (e) {
      console.warn('The draft does not begin:', e)
      problem.textContent = e.message
      start.disabled = false
      start.textContent = 'Start the draft'
    }
  }
}

/** Goes on with a kept draft, or begins one for these names. */
async function openDraft({ pack: id, set, ...kept }, names) {
  const pack = packs[id]
  const text = await pack.sets[set].load()
  const { drafting, looks } = await withCards(pack, () => ({
    drafting: new Drafting(engine, kept.record ? { kept } : { set: text, names, seed: byChance() }),
    looks: findLooks(pack),
  }))
  const keep = () => save('draft', { pack: id, set, at: Date.now(), ...drafting.keep() })
  /** The match of this draft that the player has not finished, or null. */
  const running = () => {
    const game = saved('game')
    return game?.rival?.draft === drafting.id && packs[game.pack] ? game : null
  }
  keep()
  const page = new DraftPage(root, {
    drafting, title: pack.sets[set].name, credit: JSON.parse(text).credit, cardOf: looks.named, explain, pictures: looks.pictures,
    onChange: keep,
    onLeave: () => draftScreen(),
    onNew: async () => {
      if (!await mayDrop('Begin a new draft?', 'New draft')) return
      save('draft', null)
      draftScreen()
    },
    running: () => running()?.rival.seat ?? null,
    onGoOn: () => resume(running()),
    onPlay: async seat => play(
      await withCards(pack, () => drafting.setup(seat, { seed: byChance(), best_of: drafting.best_of, bot: JSON.parse(engine.bots())[0] })), id, undefined, null, null, null, { draft: drafting.id, seat }),
  })
  if (pack.pictures) loadSet(JSON.parse(text), () => drafting.state, looks.pictures, () => page.drawSoon())
}

/** Finds the pictures of a whole set, but first those of the cards that the player sees. draft(): what the engine says about the draft right now. */
async function loadSet({ code, sheets }, draft, pictures, tell) {
  const left = new Set(Object.values(sheets).flat())
  const wanted = (names, set) => names.filter(name => !pictures.has(name)).map(name => ({ key: pictureKey({ name }), name, ...(set && { set }) }))
  try {
    while (left.size) {
      const { pack, pool = [] } = draft() ?? {}
      const seen = [...pack ?? [], ...pool].map(c => c.name).filter(name => left.has(name))
      const names = seen.length ? [...new Set(seen)] : [...left].slice(0, 75)
      // Some cards in the packs are not from the set itself.
      for (const set of [code, null]) await loadPictures({ cards: wanted(names, set), tokens: [] }, pictures, tell)
      for (const name of names) left.delete(name)
    }
  } catch (e) {
    console.warn('Not all card pictures:', e)
  }
}

// ---- Playing with others ----

/** problem: why the player is here again, or ''. */
function togetherScreen(problem = '') {
  const onOther = () => {
    forgetInvitation()
    togetherScreen()
  }
  root.replaceChildren(joinScreen({ modes: modes('together'), problem, onSeat: takeSeat, onBack: backTo, onOther }))
}

/** The code of the room did its work. Without it in the address, the same link works again later. */
const forgetInvitation = () => { if (location.hash) history.replaceState(history.state, '', '#') }

/** online: a connection that has a seat, or that comes back to one. */
function takeSeat(online) {
  forgetInvitation()
  return new OnlinePage(root, online, {
    settings, onSettings: saveSettings, saveRecord, onEnd: togetherScreen, cards: new RoomCards(online),
  })
}

/** The cards and formats that the server of a room has, as far as this page has them, too. */
class RoomCards {
  constructor(online) {
    this.online = online
  }

  /** The best one first. Its formats count for all of them. */
  get packs() {
    return this.online.welcome?.card_set === 'starter' || !packs.real ? [packs.starter] : [packs.real, packs.starter]
  }

  /** The ready-made decks for a format: [{pack, name, list}]. */
  async decks(format) {
    await ready
    const out = []
    for (const pack of this.packs) {
      for (const deck of await readyDecks(pack, format, this.packs[0])) out.push({ ...deck, pack: pack.name })
    }
    return out
  }

  /** What a list says, see readList in decks.js. */
  async read(text, format) {
    await ready
    return readList(this.packs[0], text, format)
  }

  /** What can come up with a deck, see comingUp. */
  async pictures(list) {
    await ready
    return withCards(this.packs[0], () => comingUp(this.packs[0], [JSON.parse(engine.importDeck(list)).deck]))
  }

  /**
   * What a draft of this set needs: resolves to {cardOf, credit}, see DraftPage. The pictures come into `pictures` later, and
   * tell() says when.
   */
  async draft(set, pictures, tell) {
    await ready
    const [pack] = this.packs
    const { named } = await withCards(pack, () => findLooks(pack))
    const own = JSON.parse(await pack.sets?.[set]?.load() ?? 'null')
    if (own && pack.pictures) loadSet(own, () => this.online.draft, pictures, tell)
    // The server can know cards that this page does not.
    return { cardOf: name => named(name) ?? { name, types: [] }, credit: own?.credit }
  }

  /** What the words on a card mean. */
  explain = explain

  /** Opens the search for cards to put into a deck, see DeckField. */
  async search(format, deck) {
    await ready
    return new CardSearch({ pack: this.packs[0], formats: this.online.welcome.formats, format, deck }).open()
  }
}

/** Goes back to a seat that the player had. The page shows what happens, and tries again. */
function backTo({ address, room, token }) {
  const online = connect(address)
  takeSeat(online)
  online.resume({ address, room, token }).catch(() => {})
}

/** Goes back to the seat that this tab had before the page was loaded again. */
function comeBack() {
  const seat = rememberedSeat(tabStorage)
  const invited = invitation()
  if (!seat || invited && invited.room.toUpperCase() !== seat.room) return false
  backTo(seat)
  return true
}

/**
 * Loads the engine and shows the start screen.
 *
 * options.players: players that are not part of the engine, for the "Bot" menu, by a short id.
 * Each is {name, join}. `await join({seat, deck})` makes a guest for one game, see the class
 * Table in game.js, or throws an Error that tells the user what is missing.
 */
export async function start(options = {}) {
  players = options.players ?? {}
  ready = Promise.resolve(globalThis.RULES_WASM).then(wasm => init(wasm && { module_or_path: wasm }))
  // aloneScreen tells what is wrong. A game on a server does not need the engine here.
  ready.catch(() => {})
  // A link can also be opened in a tab that shows the start screen already.
  addEventListener('hashchange', () => { if (invitation() && root.querySelector('.start')) togetherScreen() })
  if (comeBack()) return
  if (invitation()) togetherScreen()
  else await aloneScreen()
}
