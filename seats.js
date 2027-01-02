// The seats that the player has in rooms on a server. This browser keeps them, so that there is a way back after the tab
// was closed. The seat of the tab itself is in `tabStorage` of storage.js, and comes back alone when the page loads again.
import { save, saved } from './storage.js'

/** Each seat has a place of its own, because several tabs can write at the same time. */
const PLACE = 'online-seat/'
const DAY = 24 * 60 * 60 * 1000
const texts = ['address', 'room', 'token', 'name']

/** A server keeps games for 30 days. A room without one is only of use for a while, unless the player has cards from a draft there. */
const lasts = seat => Date.now() - seat.at < (seat.playing || seat.drafted ? 30 : 1) * DAY

/**
 * All that may still be there, the newest first: {address, room, token, name, others, playing, drafting, drafted, at}.
 * `others` are the names of the other people, `playing` says whether a game or a draft was on, `drafting` that it was a
 * draft, `drafted` that the player has cards from one, and the token is a secret between the player and the server.
 */
export function keptSeats() {
  let places
  try {
    places = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter(key => key?.startsWith(PLACE))
  } catch {
    return []
  }
  const seats = []
  for (const place of places) {
    const seat = saved(place)
    if (texts.every(key => typeof seat?.[key] === 'string') && Array.isArray(seat.others) && lasts(seat)) seats.push(seat)
    else remove(place)
  }
  return seats.sort((a, b) => b.at - a.at)
}

export const keepSeat = seat => save(PLACE + seat.token, { ...seat, at: Date.now() })

export const dropSeat = seat => remove(PLACE + seat.token)

function remove(place) {
  try {
    localStorage.removeItem(place)
  } catch {
    // Then nothing was kept either.
  }
}
