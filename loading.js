// Lets the player wait for the card pictures before a game, but not for long.
import { h } from './view.js'

/** The game starts without the other pictures if none came for so many milliseconds. */
const PATIENCE = 8000

/**
 * work(tell) loads something and calls tell(done, all) whenever there is more of it.
 * Resolves to true when it is done, takes too long or the player does not want to wait,
 * and to false if they want to go back.
 */
export function waitFor(work) {
  return new Promise(resolve => {
    let clock
    const count = h('p', { role: 'status' })
    const bar = h('progress', { 'aria-label': 'Card pictures' })
    const end = start => {
      clearTimeout(clock)
      clearTimeout(late)
      box.remove()
      resolve(start)
    }
    const box = h('dialog.loading', { oncancel: e => { e.preventDefault(); end(false) } },
      h('h2', {}, 'Loading the card pictures'), count, bar,
      h('p.small', {}, 'You can also start before they are all here. Until then, a card shows its text.'),
      h('div.buttons', {}, h('button.main', { type: 'button', autofocus: true, onclick: () => end(true) }, 'Start now'),
        h('button.quiet', { type: 'button', onclick: () => end(false) }, 'Back')))
    const tell = (done, all) => {
      bar.max = all
      bar.value = done
      count.textContent = `${done} of ${all}`
      clearTimeout(clock)
      clock = setTimeout(end, PATIENCE, true)
    }
    // Pictures that the browser still has take no time.
    const late = setTimeout(() => { document.body.append(box); box.showModal() }, 250)
    work(tell).then(() => end(true), () => end(true))
  })
}
