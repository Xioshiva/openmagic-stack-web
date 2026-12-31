// The start screen, and the wiring between engine, game and view.
import init, * as engine from './engine/crates/wasm/pkg/rules_wasm.js'
import { steps, Table } from './game.js'
import { packs } from './packs/index.js'
import { findPictures, findTokens } from './pictures.js'
import { h, pictureKey, View } from './view.js'

const root = document.getElementById('app')
const settings = { stops: 'useful', stopAt: savedStops(), fullControl: false, autoPay: true, delay: 400, reasons: false }
const OWN = 'own'
let packId = Object.keys(packs)[0]
let players = {}

/** The steps that the player marked in earlier games. */
function savedStops() {
  let saved
  try {
    saved = JSON.parse(localStorage.getItem('stops'))
  } catch {
    // Some previews have no storage. Then the stops last until the page is closed.
  }
  const known = list => steps.filter(s => Array.isArray(list) && list.includes(s))
  return { mine: known(saved?.mine), theirs: known(saved?.theirs) }
}

function saveStops() {
  try {
    localStorage.setItem('stops', JSON.stringify(settings.stopAt))
  } catch {
    // See savedStops.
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
    h('h1', {}, 'OpenMagic Stack test table'),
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
  // The highest bits say which face is up: 0 is the card itself, 1 the first of its `faces`.
  const definition = number => {
    // The last sixteen numbers stand for face-down cards, see `FaceDown::card`.
    if ((number & 0xfffffff) >= 0xffffff0) return { name: '', types: ['creature'], power: 2, toughness: 2, text: 'Face down.' }
    const card = read(names[number & 0xfffffff])
    return card.faces?.[(number >>> 28) - 1] ?? card
  }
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
    onSave() {
      // Such previews also forbid downloads.
      if (self !== top) return view.showText('Copy this record of the game', table.game.record())
      const url = URL.createObjectURL(new Blob([table.game.record()], { type: 'application/json' }))
      h('a', { href: url, download: `game-${setup.seed}.json` }).click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    },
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

/**
 * Loads the engine and shows the start screen.
 *
 * options.players: players that are not part of the engine, for the "Bot" menu, by a short id.
 * Each is {name, join}. `await join({seat, deck})` makes a guest for one game, see the class
 * Table in game.js, or throws an Error that tells the user what is missing.
 */
export async function start(options = {}) {
  players = options.players ?? {}
  try {
    await init(globalThis.RULES_WASM && { module_or_path: await globalThis.RULES_WASM })
    startScreen()
  } catch (e) {
    root.replaceChildren(h('p.notice', {}, `The rules engine did not load (${e.message}). Build it with engine/crates/wasm/build.sh web and open this page through a web server; see README.md.`))
  }
}
