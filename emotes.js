// Short feelings that the players of an online game show each other.
// The faces were drawn for openmagic-stack-3d-table, where they are view/ui/emote_*.svg.
import { sentence } from './online-table.js'
import { h } from './view.js'

const face = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
<defs><radialGradient id="a" cx="0.38" cy="0.28" r="0.85"><stop offset="0" stop-color="#fff0c4"/><stop offset="0.55" stop-color="#f2c879"/><stop offset="1" stop-color="#d4875a"/></radialGradient></defs>
<circle cx="32" cy="32" r="27" fill="url(#a)" stroke="#7d4a22" stroke-width="2.4"/>
`
const cheeks = `<g fill="#e0705a" opacity="0.45">
<ellipse cx="14.5" cy="37" rx="4.4" ry="3"/>
<ellipse cx="49.5" cy="37" rx="4.4" ry="3"/>
</g>
`
const lines = '<g fill="none" stroke="#3a2030" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">'

/** What this page shows, by the word that the server passes on. It leaves out all other words. */
const emotes = {
  hello: ['Hello!', `${cheeks}<circle cx="22" cy="26" r="3.6" fill="#3a2030"/>
<circle cx="23.2" cy="24.7" r="1.2" fill="#ffffff"/>
<circle cx="41" cy="26" r="3.6" fill="#3a2030"/>
<circle cx="42.2" cy="24.7" r="1.2" fill="#ffffff"/>
${lines}
<path d="M20 37C23 44 34 46 39 40"/>
</g>
<g transform="translate(50 47) rotate(18)">
<g fill="#fff0c4" stroke="#7d4a22" stroke-width="2" stroke-linejoin="round">
<path d="M-6 9C-9 5 -11 1 -12 -2C-12.5 -4.5 -9.5 -5 -8.2 -3L-6 0.5V-10C-6 -12.8 -2.2 -12.8 -2 -10V-3V-12C-2 -14.8 1.9 -14.8 2 -12V-3V-10.5C2 -13.2 5.8 -13.2 6 -10.5V-2V-7C6.2 -9.5 9.7 -9.5 10 -7V2C10 9 6 12 1 12C-2 12 -4.5 11 -6 9Z"/>
</g>
</g>
<g fill="none" stroke="#f2c879" stroke-width="2.4" stroke-linecap="round">
<path d="M60.5 27.5C62 30 62.5 32.5 62.2 35"/>
<path d="M54 25.5C55.5 26.4 56.6 27.3 57.6 28.5"/>
</g>`],
  nice: ['Nice!', `${cheeks}${lines}
<path d="M16.5 27.5C18 21.5 25 21.5 26.5 27.5"/>
<path d="M37.5 27.5C39 21.5 46 21.5 47.5 27.5"/>
</g>
<path d="M18 36H46C45 46 39 50 32 50C25 50 19 46 18 36Z" fill="#3a2030"/>
<path d="M20 36.8H44C43.8 39 43.4 40.4 42.8 41.6H21.2C20.6 40.4 20.2 39 20 36.8Z" fill="#ffffff"/>
<path d="M25.5 48C28 44.6 36 44.6 38.5 48C36.4 49.3 34.4 50 32 50C29.6 50 27.6 49.3 25.5 48Z" fill="#e0705a"/>`],
  wow: ['Wow!', `${lines}
<path d="M16 16.5C18 13.5 22 12.5 25 14"/>
<path d="M48 16.5C46 13.5 42 12.5 39 14"/>
</g>
<circle cx="21.5" cy="26" r="6.2" fill="#ffffff" stroke="#3a2030" stroke-width="1.6"/>
<circle cx="21.5" cy="26" r="2.8" fill="#3a2030"/>
<circle cx="42.5" cy="26" r="6.2" fill="#ffffff" stroke="#3a2030" stroke-width="1.6"/>
<circle cx="42.5" cy="26" r="2.8" fill="#3a2030"/>
<ellipse cx="32" cy="45" rx="6.4" ry="8" fill="#3a2030"/>
<path d="M27.4 50C29 46.8 35 46.8 36.6 50C35.3 52.2 33.8 53 32 53C30.2 53 28.7 52.2 27.4 50Z" fill="#e0705a"/>`],
  thanks: ['Thank you', `${cheeks}${lines}
<path d="M16.5 26C18 31 25 31 26.5 26"/>
<path d="M37.5 26C39 31 46 31 47.5 26"/>
<path d="M23 39C26 45 35 45 38 40"/>
</g>
<path d="M49 59C41 53 37.5 49 38.5 44.5C39.5 40.5 45.5 39.8 49 44.5C52.5 39.8 58.5 40.5 59.5 44.5C60.5 49 57 53 49 59Z" fill="#d8485f" stroke="#7d2238" stroke-width="2" stroke-linejoin="round"/>
<path d="M42.5 46C42.7 44.5 44 43.7 45.3 44" fill="none" stroke="#ffd0d4" stroke-width="1.8" stroke-linecap="round"/>`],
  good_game: ['Good game', `${cheeks}<path d="M0 -7.4L2.2 -2.6L7.3 -2.1L3.4 1.4L4.6 6.5L0 3.8L-4.6 6.5L-3.4 1.4L-7.3 -2.1L-2.2 -2.6Z" transform="translate(21.5 25)" fill="#8f3a5a" stroke="#3a2030" stroke-width="1.4" stroke-linejoin="round"/>
<path d="M0 -7.4L2.2 -2.6L7.3 -2.1L3.4 1.4L4.6 6.5L0 3.8L-4.6 6.5L-3.4 1.4L-7.3 -2.1L-2.2 -2.6Z" transform="translate(42.5 25)" fill="#8f3a5a" stroke="#3a2030" stroke-width="1.4" stroke-linejoin="round"/>
<path d="M18 36H46C45 46 39 50 32 50C25 50 19 46 18 36Z" fill="#3a2030"/>
<path d="M20 36.8H44C43.8 39 43.4 40.4 42.8 41.6H21.2C20.6 40.4 20.2 39 20 36.8Z" fill="#ffffff"/>
<path d="M25.5 48C28 44.6 36 44.6 38.5 48C36.4 49.3 34.4 50 32 50C29.6 50 27.6 49.3 25.5 48Z" fill="#e0705a"/>`],
  sorry: ['Sorry', `${lines}
<path d="M15 24C18 22.5 21.5 20 23.5 17"/>
<path d="M49 24C46 22.5 42.5 20 40.5 17"/>
<path d="M23 47.5C26 41.5 38 41.5 41 47.5"/>
</g>
<circle cx="22" cy="30" r="3.6" fill="#3a2030"/>
<circle cx="23.2" cy="28.7" r="1.2" fill="#ffffff"/>
<circle cx="42" cy="30" r="3.6" fill="#3a2030"/>
<circle cx="43.2" cy="28.7" r="1.2" fill="#ffffff"/>
<path d="M0 -7C3 -2.5 4.6 0 4.6 2.6A4.6 4.6 0 0 1 -4.6 2.6C-4.6 0 -3 -2.5 0 -7Z" transform="translate(45.5 41) scale(0.95)" fill="#8fd6ee" stroke="#2f6f96" stroke-width="1.4"/>`],
  oops: ['Oops', `${lines}
<path d="M16 19C18 17 21.5 16.5 24 17.5"/>
<path d="M48 17C46 15 42.5 14.5 40 15.5"/>
</g>
<circle cx="21.5" cy="28" r="6" fill="#ffffff" stroke="#3a2030" stroke-width="1.6"/>
<circle cx="24" cy="28.5" r="2.6" fill="#3a2030"/>
<circle cx="42.5" cy="28" r="6" fill="#ffffff" stroke="#3a2030" stroke-width="1.6"/>
<circle cx="45" cy="28.5" r="2.6" fill="#3a2030"/>
<rect x="20" y="40" width="24" height="9" rx="4" fill="#ffffff" stroke="#3a2030" stroke-width="2.8"/>
<path d="M26 40.5V48.5M32 40.5V48.5M38 40.5V48.5M21 44.5H43" stroke="#3a2030" stroke-width="1.5"/>
<path d="M0 -7C3 -2.5 4.6 0 4.6 2.6A4.6 4.6 0 0 1 -4.6 2.6C-4.6 0 -3 -2.5 0 -7Z" transform="translate(54 18) scale(1.15)" fill="#8fd6ee" stroke="#2f6f96" stroke-width="1.4"/>`],
  thinking: ['Thinking…', `${lines}
<path d="M15 18C17.5 15.5 22 15.5 24.5 18"/>
<path d="M39 20C42 18.5 46 19 48.5 21"/>
<path d="M24 43.5C28 41.5 34 41.5 38 43"/>
</g>
<circle cx="21.5" cy="27" r="5.8" fill="#ffffff" stroke="#3a2030" stroke-width="1.6"/>
<circle cx="23.5" cy="24.5" r="2.6" fill="#3a2030"/>
<circle cx="42.5" cy="28.5" r="5.8" fill="#ffffff" stroke="#3a2030" stroke-width="1.6"/>
<circle cx="44.5" cy="26" r="2.6" fill="#3a2030"/>
<g fill="#f6ecdc" stroke="#7d4a22" stroke-width="1.4">
<circle cx="48" cy="8.5" r="2.6"/>
<circle cx="55" cy="5.5" r="3.2"/>
</g>
<g fill="#fff0c4" stroke="#7d4a22" stroke-width="2" stroke-linejoin="round">
<path d="M16 61C13 57 13.5 52 17 50.5L29.5 49C33 48.8 33.5 52.6 30.5 53.2L25 54.2C28 55 28.5 59.5 25.5 61.5C22 63.5 18.5 63.5 16 61Z"/>
</g>`],
}

export const picture = word => h('img', { alt: '', draggable: false, src: `data:image/svg+xml,${encodeURIComponent(`${face}${emotes[word][1]}</svg>`)}` })

/** How long a face shows, in milliseconds. */
const SHOWS = 3000

/** The faces at the players, and the panel to choose one and to mute others. */
export class Emotes {
  /**
   * find(seat): the element of this player on the page, or null.
   * onSent: called when the player has shown one.
   */
  constructor(online, { find, onSent }) {
    this.online = online
    this.find = find
    /** What shows now, by seat. */
    this.shown = new Map()
    /** The players whose faces this one does not want to see: names by seat, as somebody else can take a seat. */
    this.muted = new Map()
    this.layer = h('div.feelings', { role: 'status' })
    this.problem = h('p.problem', { role: 'alert' })
    this.others = h('div.muting')
    const show = async word => {
      this.problem.textContent = ''
      try {
        await online.emote(word)
        onSent()
      } catch (e) {
        this.problem.textContent = `${sentence(e)}.`
      }
    }
    this.element = h('section.emotes', { 'aria-label': 'Emotes' },
      h('div.faces', {}, Object.entries(emotes).map(([word, [label]]) => h('button.quiet', { type: 'button', onclick: () => show(word) }, picture(word), label))),
      this.problem, this.others)
    online.on('emoted', ({ seat, emote }) => this.show(seat, emote))
  }

  /** Servers from before do not know them. */
  get possible() {
    return this.online.can('emote')
  }

  isMuted(seat) {
    return this.muted.has(seat) && this.muted.get(seat) === this.online.room?.seats[seat]?.name
  }

  show(seat, word) {
    const at = this.find(seat)
    if (!Object.hasOwn(emotes, word) || this.isMuted(seat) || !at) return
    this.hide(seat)
    const el = h(`div.feeling.p${seat}`, { title: this.online.room.seats[seat].name }, picture(word), h('span', {}, emotes[word][0]))
    this.layer.append(el)
    this.shown.set(seat, { el, timer: setTimeout(() => this.hide(seat), SHOWS) })
    this.place()
  }

  hide(seat) {
    const { el, timer } = this.shown.get(seat) ?? {}
    clearTimeout(timer)
    el?.remove()
    this.shown.delete(seat)
  }

  /** Next to the players, wherever those are now. */
  place() {
    for (const [seat, { el }] of this.shown) {
      const at = this.find(seat)?.getBoundingClientRect()
      if (!at) continue
      const beside = at.right + 6 + el.offsetWidth <= innerWidth
      el.style.left = `${beside ? at.right + 6 : Math.max(4, innerWidth - el.offsetWidth - 4)}px`
      el.style.top = `${Math.max(4, beside ? at.top + (at.height - el.offsetHeight) / 2 : at.bottom + 6)}px`
    }
  }

  /** After a change of the room: who can be muted. */
  update({ seats, you }) {
    const { key } = document.activeElement?.dataset ?? {}
    const switchOf = (name, seat) => h('button.switch', {
      type: 'button', role: 'switch', 'aria-checked': this.isMuted(seat), 'data-key': `mute ${seat}`,
      onclick: () => {
        if (this.isMuted(seat)) this.muted.delete(seat)
        else this.muted.set(seat, name)
        this.hide(seat)
        this.update(this.online.room)
      },
    }, h('i'), `Hide what ${name} shows`)
    this.others.replaceChildren(...seats.flatMap(({ kind, name }, seat) => (kind === 'player' && seat !== you ? [switchOf(name, seat)] : [])))
    if (key?.startsWith('mute')) this.others.querySelector(`[data-key="${key}"]`)?.focus()
  }

  close() {
    for (const seat of [...this.shown.keys()]) this.hide(seat)
  }
}
