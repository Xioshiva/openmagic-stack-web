// Finds card pictures on Scryfall, and asks it for others, see mana.js. Only addresses are kept, and nothing is
// stored in this project. Their rules: show whole cards, with artist and
// copyright line, and do not ask for the same thing again within a day.
// Questions have a limit, the files of the pictures have none.
// https://scryfall.com/docs/api

const API = 'https://api.scryfall.com'
const DAY = 24 * 60 * 60 * 1000
const KEY = 'pictures-3'
const wait = ms => new Promise(done => setTimeout(done, ms))

function readCache() {
  try {
    const all = JSON.parse(localStorage.getItem(KEY)) ?? {}
    return Object.fromEntries(Object.entries(all).filter(([, v]) => Date.now() - v.at < DAY))
  } catch {
    return {}
  }
}

function writeCache(cache) {
  try {
    localStorage.setItem(KEY, JSON.stringify(cache))
  } catch {
    // Some previews have no storage. Then it asks again next time.
  }
}

/** The picture of a card, and those of its `sides` by name if each has one. */
function pictureOf(card) {
  const faces = (card.card_faces ?? []).filter(f => f.image_uris)
  const url = (card.image_uris ?? faces[0]?.image_uris)?.normal
  const sides = Object.fromEntries(faces.map(f => [f.name, f.image_uris.normal]))
  return url && { at: Date.now(), url, artist: card.artist, sides }
}

// ---- Questions to Scryfall ----

/** When the next question may go out: twice a second is the most they want. */
let free = Promise.resolve()

/** Asks Scryfall when it is time for the next question. Resolves to the answer, or null for "nothing found". */
export function ask(path, options = {}) {
  let pause = 500
  const answer = free.then(async () => {
    const reply = await fetch(API + path, { ...options, signal: AbortSignal.timeout(20_000) })
    // Too many questions: they stop listening for this long.
    if (reply.status === 429) pause = 30_000
    if (reply.status === 404) return null
    if (!reply.ok) throw new Error(`Scryfall answered ${reply.status}`)
    return reply.json()
  })
  free = answer.catch(() => {}).then(() => wait(pause))
  return answer
}

const split = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))

/**
 * wanted: a list of {key, name, set?, faces?}. `set` picks a printing, `faces` are the names of
 * the other faces, which become keys of their own.
 * Calls use(w, found) for each of them, with a Map from key to {url, artist}, which is empty if
 * Scryfall does not know the card.
 */
export async function findPictures(wanted, use) {
  const cache = readCache()
  const id = w => [w.name, w.set].join('|')
  const give = w => {
    const picture = cache[id(w)]
    use(w, new Map(picture && [...(w.faces ?? []).map(name => [name, { ...picture, url: picture.sides?.[name] ?? picture.url }]), [w.key, picture]]))
  }
  const missing = wanted.filter(w => !cache[id(w)])
  wanted.filter(w => cache[id(w)]).forEach(give)
  for (const part of split(missing, 75)) {
    // Cards with two halves are only found by the name of the first one.
    const identifiers = part.map(({ name, set }) => ({ name: name.split(' // ')[0], ...(set && { set }) }))
    const { data = [] } = await ask('/cards/collection', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ identifiers }),
    }) ?? {}
    const fresh = {}
    for (const w of part) {
      const card = data.find(c => [c.name, ...(c.card_faces ?? []).map(f => f.name)].includes(w.name))
      const picture = card && pictureOf(card)
      if (picture) fresh[id(w)] = cache[id(w)] = picture
    }
    writeCache({ ...readCache(), ...fresh })
    part.forEach(give)
  }
}

/** How to ask for the pictures of a token, from the engine's definition. What is no creature has null for its size. */
export const tokenQuery = ({ name, power, toughness, colors }) =>
  `(!"${name}" c=${colors?.join('') || 'c'}${(power ?? null) === null ? '' : ` pow=${power} tou=${toughness}`})`

/** A size such as "*" is 0 in the engine, and in Scryfall's search. */
const size = text => (/^\*$|^X$/i.test(text) ? 0 : Number(text))

/** Whether a card of Scryfall is this token. */
export const isToken = ({ name, power, toughness, colors }, c) => c.name === name
  && [...c.colors ?? []].sort().join() === [...colors ?? []].sort().join()
  && ((power ?? null) === null ? (c.power ?? null) === null : size(c.power) === power && size(c.toughness) === toughness)

/**
 * The same for tokens: a list of {key, card}, where `card` is the engine's definition.
 * Tokens share names, so this searches by size, colours and keywords.
 */
export async function findTokens(tokens, use) {
  const cache = readCache()
  const give = t => use(t, new Map(cache[t.key] && [[t.key, cache[t.key]]]))
  tokens.filter(t => cache[t.key]).forEach(give)
  for (const part of split(tokens.filter(t => !cache[t.key]), 10)) {
    const query = `include:extras layout:token (${part.map(({ card }) => tokenQuery(card)).join(' or ')})`
    const { data = [] } = await ask(`/cards/search?q=${encodeURIComponent(query)}`, { headers: { Accept: 'application/json' } }) ?? {}
    const fresh = {}
    for (const { key, card } of part) {
      const { keywords = [], abilities = [] } = card
      const difference = c => Math.abs(c.keywords.length - keywords.length) + (abilities.length ? 0 : (c.oracle_text ?? '').includes('.') ? 1 : 0)
      const [best] = data.filter(c => isToken(card, c)).sort((a, b) => difference(a) - difference(b))
      const picture = best && pictureOf(best)
      if (picture) fresh[key] = cache[key] = picture
    }
    writeCache({ ...readCache(), ...fresh })
    part.forEach(give)
  }
}

// ---- The pictures themselves ----

/** Every picture that is loaded or on its way. Held here so that the browser does not load it a second time. */
const held = new Map()

/** Resolves to whether the picture is there. */
export function load(url) {
  if (!held.has(url)) {
    held.set(url, new Promise(done => {
      const image = new Image()
      image.onload = () => done(image)
      image.onerror = () => { held.delete(url); done(null) }
      image.src = url
    }))
  }
  return held.get(url).then(Boolean)
}

/** Loads what was found for a card, and puts it into `pictures` only then, so that no empty card lies on the table. */
export async function hold({ key }, found, pictures) {
  await Promise.all([...found].map(async ([k, picture]) => {
    if (await load(picture.url) && (k === key || !pictures.has(k))) pictures.set(k, picture)
  }))
}

/**
 * Finds and loads the pictures of cards and tokens, as above, and puts them into `pictures`.
 * tell(done, all) says how far it is. Rejects if some could not be looked up, after loading the others.
 */
export async function loadPictures({ cards, tokens }, pictures, tell) {
  const all = cards.length + tokens.length
  const loading = []
  let done = 0
  const use = (w, found) => loading.push(hold(w, found, pictures).then(() => tell(++done, all)))
  tell(0, all)
  const asked = await Promise.allSettled([findPictures(cards, use), findTokens(tokens, use)])
  await Promise.all(loading)
  const lost = asked.find(a => a.reason)
  if (lost) throw lost.reason
}
