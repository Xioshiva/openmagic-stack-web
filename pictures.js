// Finds card pictures on Scryfall. Only addresses are kept, and nothing is
// stored in this project. Their rules: show whole cards, with artist and
// copyright line, and do not ask for the same thing again within a day.
// https://scryfall.com/docs/api

const API = 'https://api.scryfall.com/cards'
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

/**
 * wanted: a list of {key, name, set?, faces?}. `set` picks a printing, `faces`
 * are the names of the other faces, which become keys of their own.
 * Returns a Map from key to {url, artist}. Cards that were not found are missing.
 */
export async function findPictures(wanted) {
  const cache = readCache()
  const id = w => [w.name, w.set].join('|')
  const missing = wanted.filter(w => !cache[id(w)])
  for (let i = 0; i < missing.length; i += 75) {
    if (i) await wait(500)
    const part = missing.slice(i, i + 75)
    // Cards with two halves are only found by the name of the first one.
    const identifiers = part.map(({ name, set }) => ({ name: name.split(' // ')[0], ...(set && { set }) }))
    const reply = await fetch(`${API}/collection`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ identifiers }),
    })
    if (!reply.ok) throw new Error(`Scryfall answered ${reply.status}`)
    const { data } = await reply.json()
    for (const w of part) {
      const card = data.find(c => [c.name, ...(c.card_faces ?? []).map(f => f.name)].includes(w.name))
      const picture = card && pictureOf(card)
      if (picture) cache[id(w)] = picture
    }
  }
  writeCache(cache)
  const found = wanted.filter(w => cache[id(w)])
  const faces = found.flatMap(w => (w.faces ?? []).map(name => {
    const picture = cache[id(w)]
    return [name, { ...picture, url: picture.sides?.[name] ?? picture.url }]
  }))
  return new Map([...faces, ...found.map(w => [w.key, cache[id(w)]])])
}

/**
 * Adds pictures of tokens to `pictures` while the game is already running.
 * Tokens share names, so this searches by size, colours and keywords.
 * tokens: a list of {key, card}, where `card` is the engine's definition.
 */
export async function findTokens(tokens, pictures) {
  const cache = readCache()
  for (const { key, card } of tokens) {
    if (!cache[key]) {
      const { name, power, toughness, colors = [], keywords = [], abilities = [] } = card
      const query = ['include:extras', 'layout:token', `!"${name}"`, `c=${colors.join('') || 'c'}`,
        power === undefined ? '' : `pow=${power} tou=${toughness}`].join(' ')
      const reply = await fetch(`${API}/search?q=${encodeURIComponent(query)}`, { headers: { Accept: 'application/json' } })
      const { data = [] } = reply.ok ? await reply.json() : {}
      const difference = c => Math.abs(c.keywords.length - keywords.length) + (abilities.length ? 0 : (c.oracle_text ?? '').includes('.') ? 1 : 0)
      const [best] = data.sort((a, b) => difference(a) - difference(b))
      const picture = best && pictureOf(best)
      if (picture) cache[key] = picture
      writeCache(cache)
      await wait(500)
    }
    if (cache[key]) pictures.set(key, cache[key])
  }
}
