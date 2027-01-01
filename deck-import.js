// Lists of one's own: reads what other programs and websites write, and says what to do with a link.

/** Websites that are asked for most. A browser lets this page read none of them, so the player copies the list. */
const sites = [
  ['mtgtop8.com', 'MTGTop8', 'press MTGO below the deck and open the file'],
  ['mtggoldfish.com', 'MTGGoldfish', 'press Download, then Text File, and open the file'],
]

/** What to do instead if the text is only a link, otherwise null. */
export function adviceFor(text) {
  const host = /^(?:https?:\/\/)?([a-z0-9.-]+\.[a-z]{2,})(?:\/\S*)?$/i.exec(text.trim())?.[1].toLowerCase()
  if (!host) return null
  const site = sites.find(([end]) => host === end || host.endsWith(`.${end}`))
  const how = site ? `On ${site[1]}, ${site[2]}.` : 'Copy the list of cards there.'
  return `A web page cannot read a deck from a link. ${how} Then paste the cards here.`
}

/** What the engine's importDeck found, in a few sentences. */
export function wordsFor({ deck, unknown, notes }) {
  const count = list => (list ?? []).reduce((sum, [, n]) => sum + n, 0)
  const { commanders = [], sideboard } = deck
  const cards = count(deck.main) + commanders.length
  const said = [`${cards} ${cards === 1 ? 'card' : 'cards'}${count(sideboard) ? ` and ${count(sideboard)} in the sideboard` : ''}${
    commanders.length ? `, led by ${commanders.join(' and ')}` : ''}.`]
  if (unknown.length) said.push(`Not known here: ${unknown.slice(0, 5).join(', ')}${unknown.length > 5 ? ` and ${unknown.length - 5} more` : ''}.`)
  return [...said, ...notes.slice(0, 3).map(n => `${n[0].toUpperCase()}${n.slice(1)}.`)].join(' ')
}
