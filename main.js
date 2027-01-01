// The start screen, and the wiring between engine, game and view.
import init, * as engine from './engine/crates/wasm/pkg/rules_wasm.js'
import { DeckField } from './deck-field.js'
import { formatInWords, readList, readyDecks, withCards } from './decks.js'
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
  } catch (e) {
    root.replaceChildren(h('div.start', {}, modes('alone'),
      h('p', {}, `The rules engine did not load (${e.message}). Build it with engine/crates/wasm/build.sh web and open this page through a web server; see README.md.`)))
    return
  }
  await startScreen()
}

async function startScreen() {
  const pack = packs[packId]
  const pick = (name, options, selected, props = {}) =>
    h('select', { name, ...props }, options.map(([value, label]) => h('option', { value, selected: value === selected }, label)))
  const cards = h('label', {}, 'Cards ', pick('pack', Object.entries(packs).map(([id, p]) => [id, p.name]), packId, {
    onchange: async e => {
      packId = e.target.value
      await startScreen()
      root.querySelector('.start [name=pack]')?.focus()
    },
  }))
  const top = [h('h1', {}, 'OpenMagic Stack test table'), modes('alone'),
    h('p', {}, 'Play against bots. The rules come from the engine; this page only draws them.')]
  const note = h('p', { role: 'status' }, 'Loading the cards…')
  const waiting = h('div.start', {}, ...top, cards, note)
  root.replaceChildren(waiting)

  // The formats and the ready-made decks come with the cards.
  const decksOf = new Map()
  const load = async format => {
    if (!decksOf.has(format)) decksOf.set(format, await readyDecks(pack, format))
  }
  let formats, chosen
  try {
    formats = await withCards(pack, () => JSON.parse(engine.formats()))
    chosen = formats.find(f => f.id === saved('format')) ?? formats.find(f => f.id === 'sixty_card')
    await load(chosen.id)
  } catch (e) {
    note.textContent = `The cards did not load (${e.message}).`
    return
  }
  // The player can have gone somewhere else meanwhile.
  if (!waiting.isConnected) return

  const read = text => readList(pack, text, chosen.id)
  const mine = new DeckField({ label: 'Your deck', name: 'mine', rows: 12, read })
  const theirs = new DeckField({ label: "The bot's deck", name: 'theirs', rows: 12, read })
  const deckFields = [mine, theirs].map(d => h('fieldset', {}, h('legend', {}, d.label), d.select, d.list, d.led, d.told))
  const opponents = h('select', { name: 'opponents' })
  const inWords = h('p.small', { role: 'status' })
  const showFormat = () => {
    inWords.textContent = `${formatInWords(chosen)}.`
    const decks = decksOf.get(chosen.id)
    for (const [i, field] of [mine, theirs].entries()) {
      // A list of their own stays.
      const own = field.decks.length && !field.known
      field.offer(decks, own || !decks.length ? -1 : i % decks.length)
    }
    const { value } = opponents
    const most = Math.min(3, chosen.max_players - 1)
    opponents.replaceChildren(...Array.from({ length: most }, (_, i) => h('option', { value: i + 1 }, `${i + 1}`)))
    opponents.value = Math.min(value || 1, most)
  }
  const format = pick('format', formats.map(f => [f.id, f.name]), chosen.id, {
    onchange: async () => {
      const wanted = format.value
      await load(wanted)
      if (format.value !== wanted) return
      chosen = formats.find(f => f.id === wanted)
      save('format', wanted)
      showFormat()
    },
  })
  showFormat()

  const start = h('button.main', { type: 'button', onclick: () => begin(new FormData(form)) }, 'Start game')
  // Previews in other apps often forbid sending forms, so the button does it all.
  const form = h('form.start', { onsubmit: e => e.preventDefault() }, ...top,
    h('div.rules', {}, h('div.fields', {}, cards, h('label', {}, 'Format ', format)), inWords),
    h('div.decks', {}, deckFields),
    h('div.fields', {},
      h('label', {}, 'Your name ', h('input', { name: 'name', value: 'Player', size: 10, maxLength: 30 })),
      h('label', {}, 'Your seat ', pick('who', [['me', 'I play'], ['bot', 'a bot plays, I watch']])),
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
      const format = chosen.id
      const deck = async (field, owner) => {
        const { list } = await field.take().catch(e => { throw new Error(`${owner}: ${e.message}`) })
        return withCards(pack, () => {
          const parsed = engine.parseDeck(list)
          const problems = JSON.parse(engine.checkDeck(format, parsed))
          if (problems.length) throw new Error(`${owner}: ${problems.map(p => p.message).join('; ')}`)
          return JSON.parse(parsed)
        })
      }
      const ours = await deck(mine, 'Your deck')
      const other = await deck(theirs, "The bot's deck")
      const player = players[data.get('bot')]
      const bot = player ? JSON.parse(engine.bots())[0] : data.get('bot')
      const called = player ? 'AI' : 'Bot'
      const count = Number(data.get('opponents'))
      const me = data.get('who') === 'bot' ? { name: called, bot } : { name: data.get('name').trim() || 'Player' }
      const others = Array.from({ length: count }, (_, i) => ({ name: count > 1 || me.bot ? `${called} ${i + 1}` : called, deck: other, bot }))
      const seats = [{ ...me, deck: ours }, ...others]
      for (const [i, seat] of seats.entries()) if (player && seat.bot) guests[i] = await player.join({ seat: i, deck: seat.deck })
      const looks = await findLooks(pack, [ours, other])
      // The player can have gone somewhere else meanwhile.
      if (!form.isConnected) throw new Error('not here any more')
      play({ format, seed, seats }, looks, guests)
    } catch (e) {
      for (const guest of Object.values(guests)) guest.close?.()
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
  return new OnlinePage(root, online, { settings, onStops: saveStops, saveRecord, onEnd: togetherScreen, cards: new RoomCards(online) })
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
