// How the engine foresees a fight, in words. See "How a fight would end" in engine/docs/SESSION.md.
// Nothing here knows about the page.
import { listed } from './news.js'

/** "a and b ×2", or only how many they are. */
const some = names => (new Set(names).size > 3 ? `${names.length} creatures` : listed(names))

/** What becomes of a player: "Bot takes 5 damage, 20 → 15 life". */
function ending({ player, damage, life, poison, lost }, { view, names, you }) {
  const before = view.players[player]
  const s = player === you ? '' : 's'
  const changes = [
    life !== before.life && `${before.life} → ${life} life`,
    poison !== before.poison && `${before.poison} → ${poison} poison`,
  ].filter(Boolean)
  const all = [damage ? `take${s} ${damage} damage` : changes.length ? `go${s ? 'es' : ''} from` : '', ...changes].filter(Boolean)
  const what = damage ? all.join(', ') : all.join(' ')
  return `${player === you ? 'You' : names[player]} ${lost ? `${what ? `${what}, and ` : ''}lose${s} the game` : what}.`
}

/**
 * fight: the engine's answer. view, names: as in an update. you: the seat of the player, or null if they only watch.
 * nameOf(id): the name of a permanent. open: whether blocks are still to come, which the engine leaves out.
 * Returns sentences.
 */
export function foretold(fight, { view, names, you, nameOf, open = false }) {
  const { gone = [], may_go: may = [], at_risk: risk = [], players = [], unsure } = fight
  const named = ids => ids.map(id => nameOf(id))
  const out = players.map(p => ending(p, { view, names, you }))
  for (const { id: seat } of view.players) {
    const theirs = gone.filter(id => view.battlefield.find(c => c.id === id)?.now.controller === seat)
    if (theirs.length) out.push(`${seat === you ? 'You lose' : `${names[seat]} loses`} ${some(named(theirs))}.`)
  }
  if (may.length) out.push(`${some(named(may))} may die.`)
  if (!out.length) out.push('Nothing dies, and nobody loses life.')
  if (open) out[0] = `Without blocks, ${out[0].replace(/^(You|Nothing)/, w => w.toLowerCase())}`
  if (risk.length) out.push(`A block could kill ${some(named(risk))}.`)
  if (unsure) out.push('A trigger may still change this.')
  return out
}
