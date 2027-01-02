// Mana symbols. The page has its own: coloured circles with letters. For packs with real cards,
// the official ones cover them. Those belong to Wizards of the Coast, so none is stored in this
// project: the player's browser gets them from Scryfall. Until one is there, and without a
// connection, our circle stays. The look of both is in style.css, at `.symbol` and `.count`.
import { ask, load } from './pictures.js'
import { save, saved } from './storage.js'

const KEY = 'symbols-1'
const DAY = 24 * 60 * 60 * 1000
/** So many milliseconds after a failure, it tries again. */
const PAUSE = 60 * 1000

/** A symbol without its braces, the same text for {U/W} and {W/U}. */
export const symbolKey = symbol => symbol.toUpperCase().split('/').sort().join('/')

/** The list of Scryfall as pairs of a key and the address of a picture, without the symbols of joke cards. */
export const addresses = ({ data }) => data
  .filter(({ symbol, svg_uri: url, funny }) => !funny && /^\{[\w/]+\}$/.test(symbol) && /^https:\/\/svgs\.scryfall\.io\/[\w./-]+$/.test(url))
  .map(({ symbol, svg_uri: url }) => [symbolKey(symbol.slice(1, -1)), url])

/** These are black shapes without a circle, so they get one from us. */
const BARE = ['E', 'P', 'H', 'PW', 'TK', 'CHAOS']

/** The official symbols that are loaded: their addresses by key. */
const official = new Map()
let shown = false
/** Whether they are on their way or here. */
let asked = false

/** Draws an element as the symbol that it stands for. Its letter stays in the page, for screen readers and for copying. */
function dress(el) {
  const key = el.dataset.symbol
  const url = shown && official.get(key)
  el.classList.toggle('official', Boolean(url))
  el.classList.toggle('bare', Boolean(url) && BARE.includes(key))
  if (url) el.style.setProperty('--symbol', `url("${url}")`)
  else el.style.removeProperty('--symbol')
}

const dressAll = (which = '[data-symbol]') => document.querySelectorAll(which).forEach(dress)

/** Makes an element stand for a symbol such as "G" or "2/W". Returns the element. */
export function asSymbol(el, symbol) {
  el.dataset.symbol = symbolKey(symbol)
  dress(el)
  return el
}

/** Shows the official symbols on the whole page as soon as they are loaded, or our own again. */
export async function officialSymbols(on) {
  if (on !== shown) {
    shown = on
    dressAll()
  }
  if (!on || asked) return
  asked = true
  try {
    const there = await Promise.all((await list()).map(async ([key, url]) => {
      if (!official.has(key)) {
        if (!await load(url)) return false
        official.set(key, url)
        dressAll(`[data-symbol="${key}"]`)
      }
      return true
    }))
    if (there.every(Boolean)) return
  } catch (e) {
    console.warn('No official mana symbols yet:', e)
  }
  setTimeout(() => { asked = false; officialSymbols(shown) }, PAUSE)
}

/** Asks for the list once a day. An older one is better than none. */
async function list() {
  const kept = saved(KEY)
  if (kept && Date.now() - kept.at < DAY) return kept.list
  try {
    const fresh = addresses(await ask('/symbology', { headers: { Accept: 'application/json' } }))
    save(KEY, { at: Date.now(), list: fresh })
    return fresh
  } catch (e) {
    if (kept) return kept.list
    throw e
  }
}
