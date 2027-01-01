// The start screen, and the wiring between engine, game and view.
import init, * as engine from './engine/crates/wasm/pkg/rules_wasm.js'
import { defaults, definitionOf, steps, Table } from './game.js'
import { connect, joinScreen } from './lobby.js'
import { rememberedSeat } from './online.js'
import { OnlinePage } from './online-page.js'
import { packs } from './packs/index.js'
import { findPictures, findTokens } from './pictures.js'
import { save, saved, tabStorage } from './storage.js'
import { h, pictureKey, View } from './view.js'

const root = document.getElementById('app')
const settings = savedSettings()
const OWN = 'own'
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

const saveSettings = () => save('settings', { ...settings, fullControl: false })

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
    const list = h('textarea', { name: `${name}-list`, rows: 12, spellcheck: false, 'aria-label': `${label}: card list` })
    const select = pick(name, [...names.map(d => [d, d]), [OWN, 'My own list']], names[index % names.length])
    const update = () => {
      list.readOnly = select.value !== OWN
      if (select.value !== OWN) list.value = pack.decks[select.value]
    }
    select.addEventListener('change', update)
    update()
    return h('fieldset', {}, h('legend', {}, label), select, list)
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
    keptGame(),
    h('label.wide', {}, 'Cards ', pick('pack', Object.entries(packs).map(([id, p]) => [id, p.name]), packId, {
      onchange: e => { packId = e.target.value; remember(); startScreen() },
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
  // As it was the last time. Each change also brings the fields that depend on it up to date.
  for (const [name, value] of Object.entries(saved('start') ?? {})) {
    const field = form.elements[name]
    if (name === 'pack' || !field || (field.options && ![...field.options].some(o => o.value === value))) continue
    field.value = value
    if (field.options) field.dispatchEvent(new Event('change'))
  }
  form.addEventListener('change', remember)
  root.replaceChildren(form)

  function remember() {
    const choices = Object.fromEntries(new FormData(form))
    delete choices.seed
    for (const deck of ['mine', 'theirs']) if (choices[deck] !== OWN) delete choices[`${deck}-list`]
    save('start', choices)
  }

  async function begin(data) {
    form.querySelector('.problem').textContent = ''
    remember()
    start.disabled = true
    start.textContent = 'Loading cards…'
    try {
      const seed = data.get('seed').trim() || String(crypto.getRandomValues(new Uint32Array(1))[0])
      if (!/^\d+$/.test(seed)) throw new Error('The seed must be a whole number.')
      engine.useCards(await pack.load())
      const format = data.get('format')
      // Lists from other programs name both faces of a card, or only the first half.
      const cards = JSON.parse(engine.cardNames())
      const first = name => name.split(' // ')[0]
      const names = new Map([...cards.map(n => [first(n), n]), ...cards.map(n => [n, n])])
      const known = name => names.get(name) ?? names.get(first(name)) ?? name
      const deck = (key, owner) => {
        const list = JSON.parse(engine.parseDeck(data.get(`${key}-list`)))
        for (const part of ['main', 'sideboard']) list[part] = (list[part] ?? []).map(([name, n]) => [known(name), n])
        list.commanders = (list.commanders ?? []).map(known)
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
      await play({ format, seed, seats }, packId, player && data.get('bot'))
    } catch (e) {
      form.querySelector('.problem').textContent = e.message
      start.disabled = false
      start.textContent = 'Start game'
    }
  }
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

/** The game that the player has not finished, with a button to go on, or null. */
function keptGame() {
  const game = saved('game')
  let record
  try {
    record = JSON.parse(game.record)
  } catch {
    return null
  }
  const { setup: { seats }, summary: { turn, players: counts } } = record
  const list = names => new Intl.ListFormat('en').format(names)
  const bots = seats.filter(s => s.bot).map(s => s.name)
  const mine = !seats[0].bot
  const when = new Date(game.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
  const problem = h('p.problem', { role: 'alert' })
  const go = h('button.main', { type: 'button', onclick: goOn }, 'Go on')
  const box = h('section.kept', { 'aria-label': 'Your last game' },
    h('p', {}, h('strong', {}, mine ? `Your game against ${list(bots)} is not over.` : `The game of ${list(bots)} is not over.`),
      ` Turn ${turn}, ${mine ? `you have ${counts[0].life} life, ` : ''}last played ${when}. A new game takes its place.`),
    problem,
    h('div.buttons', {}, go, h('button.quiet', { type: 'button', onclick: () => { save('game', null); box.remove() } }, 'Delete it')))
  return box

  async function goOn() {
    problem.textContent = ''
    go.disabled = true
    go.textContent = 'Loading cards…'
    try {
      engine.useCards(await packs[game.pack].load())
      await play(record.setup, game.pack, game.guest, game.record)
    } catch (e) {
      console.warn('The game does not go on:', e)
      problem.textContent = e.refused ? 'This game was played with another version of the rules, so it can\'t go on with this one.' : e.message
      go.textContent = 'Go on'
      go.disabled = false
    }
  }
}

/**
 * Starts a game, or goes on with `record`, which has a setup of its own.
 * guest: the id of the player from outside the engine who plays instead of the bots, if any.
 */
async function play(setup, pack, guest, record = null) {
  const { seats, seed } = setup
  const guests = {}
  let looks
  try {
    for (const [i, seat] of seats.entries()) if (guest && seat.bot) guests[i] = await players[guest].join({ seat: i, deck: seat.deck })
    looks = await findLooks(packs[pack], seats.map(s => s.deck))
  } catch (e) {
    for (const g of Object.values(guests)) g.close?.()
    throw e
  }
  let table
  let kept
  /** Keeps the game in the browser for as long as the player can go on with it. */
  const keep = ({ state: { view, revision }, game, watching }) => {
    if (view.result || (view.players[0].lost && !watching)) return save('game', null)
    if (kept === revision) return
    kept = revision
    save('game', { pack, guest, at: Date.now(), record: game.record() })
  }
  settings.fullControl = false
  const view = new View(root, {
    looks,
    onSettings: saveSettings,
    onLeave() {
      table.close()
      save('game', null)
      view.destroy()
      startScreen()
    },
    onSave: () => saveRecord(view, table.game.record(), seed),
  })
  try {
    table = new Table(engine, setup, settings, t => { view.draw(t); keep(t) }, guests, record)
  } catch (e) {
    view.destroy()
    for (const g of Object.values(guests)) g.close?.()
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
  return new OnlinePage(root, online, { settings, onSettings: saveSettings, saveRecord, onEnd: togetherScreen })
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
