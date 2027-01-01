// The start screen, and the wiring between engine, game and view.
import init, * as engine from './engine/crates/wasm/pkg/rules_wasm.js'
import { adviceFor, wordsFor } from './deck-import.js'
import { definitionOf, steps, Table } from './game.js'
import { connect, joinScreen } from './lobby.js'
import { rememberedSeat } from './online.js'
import { OnlinePage } from './online-page.js'
import { packs } from './packs/index.js'
import { findPictures, findTokens } from './pictures.js'
import { save, saved, tabStorage } from './storage.js'
import { h, pictureKey, View } from './view.js'

const root = document.getElementById('app')
const settings = { stops: 'useful', stopAt: savedStops(), fullControl: false, autoPay: true, delay: 400, reasons: false }
const OWN = 'own'
let packId = Object.keys(packs)[0]
let players = {}
/** Resolves when the engine is loaded. */
let ready

/** The steps that the player marked in earlier games. */
function savedStops() {
  const marked = saved('stops')
  const known = list => steps.filter(s => Array.isArray(list) && list.includes(s))
  return { mine: known(marked?.mine), theirs: known(marked?.theirs) }
}

const saveStops = () => save('stops', settings.stopAt)

/** The buttons that change between the two start screens. */
const modes = now => h('nav.modes', { 'aria-label': 'How to play' }, [
  ['alone', 'Play against bots', aloneScreen], ['together', 'Play with others', () => togetherScreen()],
].map(([id, label, show]) => h('button', {
  type: 'button', ...(id === now && { 'aria-current': 'page' }),
  onclick: async () => {
    await show()
    root.querySelector('.modes [aria-current]')?.focus()
  },
}, label)))

async function aloneScreen() {
  try {
    await ready
    startScreen()
  } catch (e) {
    root.replaceChildren(h('div.start', {}, modes('alone'),
      h('p', {}, `The rules engine did not load (${e.message}). Build it with engine/crates/wasm/build.sh web and open this page through a web server; see README.md.`)))
  }
}

function startScreen() {
  const pack = packs[packId]
  const names = Object.keys(pack.decks)
  const formats = JSON.parse(engine.formats())
  const pick = (name, options, selected, props = {}) =>
    h('select', { name, ...props }, options.map(([value, label]) => h('option', { value, selected: value === selected }, label)))
  const deckPicker = (label, name, index) => {
    const told = h('p.small', { role: 'status' })
    const list = h('textarea', {
      name: `${name}-list`, rows: 12, spellcheck: false, 'aria-label': `${label}: card list`,
      placeholder: 'Paste a list, as Moxfield, MTGTop8, Archidekt, Arena and others write it:\n\n24 Forest\n4 Llanowar Elves (M19) 314\n…',
    })
    // After a paste at once, and when the player is done with the field.
    const look = async () => {
      const text = list.value.trim()
      if (list.readOnly || !text) return told.replaceChildren()
      const words = adviceFor(text) ?? wordsFor(await readList(pack, text))
      if (text === list.value.trim()) told.textContent = words
    }
    list.addEventListener('change', look)
    list.addEventListener('paste', () => setTimeout(look))
    const select = pick(name, [...names.map(d => [d, d]), [OWN, 'My own list']], names[index % names.length])
    const update = () => {
      list.readOnly = select.value !== OWN
      if (select.value !== OWN) list.value = pack.decks[select.value]
      told.replaceChildren()
    }
    select.addEventListener('change', update)
    update()
    return h('fieldset', {}, h('legend', {}, label), select, list, told)
  }
  const opponents = h('select', { name: 'opponents' })
  const format = pick('format', formats.map(f => [f.id, f.name]), 'sixty_card')
  const seats = () => {
    const most = Math.min(3, formats.find(f => f.id === format.value).max_players - 1)
    opponents.replaceChildren(...Array.from({ length: most }, (_, i) => h('option', { value: i + 1 }, `${i + 1}`)))
  }
  format.addEventListener('change', seats)
  seats()

  const start = h('button.main', { type: 'button', onclick: () => begin(new FormData(form)) }, 'Start game')
  // Previews in other apps often forbid sending forms, so the button does it all.
  const form = h('form.start', { onsubmit: e => e.preventDefault() },
    h('h1', {}, 'OpenMagic Stack test table'), modes('alone'),
    h('p', {}, 'Play against bots. The rules come from the engine; this page only draws them.'),
    h('label.wide', {}, 'Cards ', pick('pack', Object.entries(packs).map(([id, p]) => [id, p.name]), packId, {
      onchange: e => { packId = e.target.value; startScreen() },
    })),
    h('div.decks', {}, deckPicker('Your deck', 'mine', 0), deckPicker("The bot's deck", 'theirs', 1)),
    h('div.fields', {},
      h('label', {}, 'Your name ', h('input', { name: 'name', value: 'Player', size: 10, maxLength: 30 })),
      h('label', {}, 'Your seat ', pick('who', [['me', 'I play'], ['bot', 'a bot plays, I watch']])),
      h('label', {}, 'Deck rules ', format),
      h('label', {}, 'Opponents ', opponents),
      h('label', {}, 'Bot ', pick('bot', [...JSON.parse(engine.bots()).map(b => [b, b]), ...Object.entries(players).map(([id, p]) => [id, p.name])])),
      h('label', {}, 'Seed ', h('input', { name: 'seed', inputMode: 'numeric', placeholder: 'random', size: 12, title: 'The same seed and decks give the same shuffles' }))),
    h('p.problem', { role: 'alert' }),
    start,
    h('p.small', {}, pack.credit ?? 'Unofficial fan project, not affiliated with Wizards of the Coast.'))
  root.replaceChildren(form)

  async function begin(data) {
    form.querySelector('.problem').textContent = ''
    start.disabled = true
    const guests = {}
    start.textContent = 'Loading cards…'
    try {
      const seed = data.get('seed').trim() || String(crypto.getRandomValues(new Uint32Array(1))[0])
      if (!/^\d+$/.test(seed)) throw new Error('The seed must be a whole number.')
      engine.useCards(await pack.load())
      const format = data.get('format')
      const deck = (key, owner) => {
        const text = data.get(`${key}-list`)
        const advice = adviceFor(text)
        if (advice) throw new Error(`${owner}: ${advice}`)
        const list = JSON.parse(engine.importDeck(text)).deck
        const parsed = JSON.stringify(list)
        const problems = JSON.parse(engine.checkDeck(format, parsed))
        if (problems.length) throw new Error(`${owner}: ${problems.map(p => p.message).join('; ')}`)
        return list
      }
      const mine = deck('mine', 'Your deck')
      const theirs = deck('theirs', "The bot's deck")
      const player = players[data.get('bot')]
      const bot = player ? JSON.parse(engine.bots())[0] : data.get('bot')
      const called = player ? 'AI' : 'Bot'
      const count = Number(data.get('opponents'))
      const me = data.get('who') === 'bot' ? { name: called, bot } : { name: data.get('name').trim() || 'Player' }
      const others = Array.from({ length: count }, (_, i) => ({ name: count > 1 || me.bot ? `${called} ${i + 1}` : called, deck: theirs, bot }))
      const seats = [{ ...me, deck: mine }, ...others]
      for (const [i, seat] of seats.entries()) if (player && seat.bot) guests[i] = await player.join({ seat: i, deck: seat.deck })
      play({ format, seed, seats }, await findLooks(pack, [mine, theirs]), guests)
    } catch (e) {
      for (const guest of Object.values(guests)) guest.close?.()
      form.querySelector('.problem').textContent = e.message
      start.disabled = false
      start.textContent = 'Start game'
    }
  }
}

/** What a list from anywhere says, with the names of this pack's cards: see importDeck in engine/docs/FORMATS.md. */
async function readList(pack, text) {
  await ready
  engine.useCards(await pack.load())
  return JSON.parse(engine.importDeck(text))
}

/**
 * What the view needs to know about the cards: definitions, and pictures for
 * these decks. `more` is done when the pictures of tokens are there too.
 */
async function findLooks(pack, decks) {
  // Card numbers in the engine's messages are positions in this list.
  const names = JSON.parse(engine.cardNames())
  const all = new Set(names)
  const known = new Map()
  const read = name => {
    if (!known.has(name)) known.set(name, JSON.parse(engine.card(name)))
    return known.get(name)
  }
  const definition = number => definitionOf(number, front => read(names[front]))
  const looks = { definition, credit: pack.credit, pictures: new Map() }
  if (!pack.pictures) return looks

  const { printings = {} } = pack.pictures
  const inDecks = new Set(decks.flatMap(d => [...d.main, ...d.sideboard ?? []].map(([name]) => name).concat(d.commanders ?? [])))
  try {
    looks.pictures = await findPictures([...inDecks].map(name => ({
      key: pictureKey({ name }), name, set: printings[name], faces: read(name).faces?.map(f => f.name),
    })))
  } catch (e) {
    console.warn('No card pictures:', e)
    return { ...looks, failed: true }
  }
  // Grows while it is read, because tokens can make other tokens.
  const made = new Set(inDecks)
  const tokens = new Set()
  for (const name of made) {
    for (const token of tokensOf(read(name)).filter(t => all.has(t))) {
      tokens.add(token)
      made.add(token)
    }
  }
  looks.more = findTokens([...tokens].map(name => ({ key: pictureKey(read(name)), card: read(name) })), looks.pictures)
    .catch(e => console.warn('No token pictures:', e))
  for (const { url } of looks.pictures.values()) new Image().src = url
  return looks
}

/** The tokens that a card can make. */
const tokensOf = card => [...JSON.stringify(card).matchAll(/"token":"([^"]+)"/g)].map(([, name]) => name)

function play(setup, looks, guests) {
  let table
  settings.fullControl = false
  const view = new View(root, {
    looks,
    onStops: saveStops,
    onLeave() {
      table.close()
      view.destroy()
      startScreen()
    },
    onSave: () => saveRecord(view, table.game.record(), setup.seed),
  })
  try {
    table = new Table(engine, setup, settings, t => view.draw(t), guests)
  } catch (e) {
    view.destroy()
    throw e
  }
  table.run()
  looks.more?.then(() => view.drawSoon())
}

/** Gives the player a file that replays a game. */
function saveRecord(view, record, name) {
  // Previews in other apps also forbid downloads.
  if (self !== top) return view.showText('Copy this record of the game', record)
  const url = URL.createObjectURL(new Blob([record], { type: 'application/json' }))
  h('a', { href: url, download: `game-${name}.json` }).click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// ---- Playing with others ----

/** problem: why the player is here again, or ''. */
function togetherScreen(problem = '') {
  root.replaceChildren(joinScreen({ modes: modes('together'), problem, onSeat: takeSeat }))
}

/** online: a connection that has a seat, or that comes back to one. */
function takeSeat(online) {
  // The code of the room did its work, and the same link should work again later.
  if (location.hash) history.replaceState(history.state, '', '#')
  return new OnlinePage(root, online, {
    settings, onStops: saveStops, saveRecord, onEnd: togetherScreen,
    readList: text => readList(online.welcome?.card_set === 'starter' ? packs.starter : packs.real ?? packs.starter, text),
  })
}

/** The room in the address of this page, or null. */
const invitation = () => new URLSearchParams(location.hash.slice(1)).get('room')

/** Goes back to the seat that this tab had before the page was loaded again. */
function comeBack() {
  const seat = rememberedSeat(tabStorage)
  const invited = invitation()
  if (!seat || invited && invited !== seat.room) return false
  const online = connect(seat.address)
  takeSeat(online)
  // The page shows what happens, and tries again.
  online.resume(seat).catch(() => {})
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
