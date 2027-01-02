// What a card has at the moment beyond what is printed on it: abilities that something gives it for a while,
// and its own that only count under a condition. The engine says what a card has now, and its definition what
// is printed on it. All that is told here is the difference.

const colors = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' }

// What the engine calls rules for a permanent. Others are told with the engine's own word.
const rules = {
  cant_attack: "Can't attack", cant_block: "Can't block", cant_be_blocked: "Can't be blocked", must_attack: 'Must attack',
  must_block: 'Must block', doesnt_untap: "Doesn't untap", cant_activate: "Can't use abilities",
  cant_activate_but_mana: 'Only mana abilities', cant_be_regenerated: "Can't regenerate", cant_be_sacrificed: "Can't be sacrificed",
  ignores_defender: 'Attacks as if it had no defender', attacks_with_haste: 'Can attack at once', abilities_with_haste: 'Can tap at once',
  no_combat_damage: 'Deals no combat damage', damage_by_toughness: 'Deals damage by toughness',
  as_though_unblocked: 'Hits as if unblocked', exiled_instead_of_dying: 'Exiled if it dies', always_regenerates: 'Regenerates',
}

/** So many stand on a card on the table. More would cover its picture. */
const most = 3

const title = s => s.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())

/** What is in `now` more often than in `before`. */
function beyond(now = [], before = []) {
  const left = before.map(x => JSON.stringify(x))
  return now.filter(x => {
    const at = left.indexOf(JSON.stringify(x))
    if (at >= 0) left.splice(at, 1)
    return at < 0
  })
}

/** The rules that the card always has for itself, by what is printed on it. */
const always = printed => (printed.abilities ?? []).map(a => a.static)
  .filter(a => a?.affects === 'this' && !a.if)
  .flatMap(a => a.gives ?? []).map(g => g?.rule).filter(Boolean)

/** What something is protected from: "red", "artifacts", "white and black". Empty if this is too long to tell. */
function from(what) {
  if (typeof what === 'string') return { any: 'everything', colorless: 'colorless' }[what] ?? ''
  const [[kind, which], more] = Object.entries(what ?? { '': '' })
  if (more) return ''
  if (typeof which === 'string') {
    if (kind === 'color') return colors[which] ?? ''
    if (kind === 'type' || kind === 'subtype') return which.replace(/y$/, 'ie') + 's'
    if (kind === 'controller' && which === 'opponent') return 'opponents'
    return kind === 'not' && which === 'colorless' ? 'colors' : ''
  }
  if (!Array.isArray(which) || (kind !== 'any_of' && kind !== 'all')) return ''
  // What stays attached to it is an exception for all of them.
  const told = which.filter(w => !w?.keeps).map(from)
  // Of several that have to be true together, the words would say too much.
  return told.includes('') || (kind === 'all' && told.length > 1) ? '' : told.join(' and ')
}

/** "Ward {2}", "Protection from red", "Forestwalk". */
function told(keyword) {
  if (typeof keyword === 'string') return title(keyword)
  const [[name, more]] = Object.entries(keyword)
  if (name === 'protection' || name === 'hexproof_from') return `${title(name.split('_')[0])} from ${from(more) || 'some things'}`
  if (name === 'landwalk' && more?.subtype) return `${more.subtype}walk`
  // A number, mana or both. Other costs and numbers that are still to be counted stand in the text of the card.
  const parts = typeof more === 'object' ? [more?.number, more?.cost] : [more]
  return [title(name), ...parts.filter(p => typeof p === 'number' || (typeof p === 'string' && p[0] === '{'))].join(' ')
}

/**
 * ["Indestructible", "Protection from red", "Can't be blocked"]: all of it in words. `printed` is the definition of
 * the card, and without one nothing is known to be gained.
 */
export function gained(card, printed) {
  if (!printed?.types?.length) return []
  // A Siege is one by its type.
  const words = beyond(card.now.keywords, [...printed.keywords ?? [], 'siege']).map(told)
  const bound = beyond(card.now.restrictions, always(printed)).filter(r => typeof r === 'string').map(r => rules[r] ?? title(r).replace('Cant ', "Can't "))
  const more = card.now.given?.length
  return [...new Set(words), ...bound, ...(more ? [more === 1 ? '1 more ability' : `${more} more abilities`] : [])]
}

/** The printed keywords that it does not have now. */
export const lost = (card, printed) => (printed?.types?.length ? beyond(printed.keywords, card.now.keywords).map(told) : [])

/** The same for writing it on a card: the first of these words, and how many more there are. */
export const few = words => (words.length > most ? [...words.slice(0, most - 1), `+${words.length - most + 1} more`] : words)
