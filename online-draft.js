// A draft with others, in a room on a server: the same pages as in a draft against bots, but the server deals the packs.
// Names come from strangers. h() never reads text as HTML.
import { DraftPage } from './draft-page.js'
import { Building } from './draft.js'
import { sentence } from './online-table.js'
import { save, saved } from './storage.js'
import { h } from './view.js'

/** Where the browser keeps the deck that the player works on. The server only knows the one that is ready. */
const DECK = 'online-draft'

const listed = names => new Intl.ListFormat('en').format(names)
/** The people at the table of a draft for whom something is true, by name. */
const people = (seats, test) => seats.filter(s => !s.bot && test(s)).map(s => s.name)

/** What `Drafting` in draft.js is for a draft on this page. Its answers come later, as promises. */
export class OnlineDrafting extends Building {
  constructor(online) {
    super()
    this.online = online
    const kept = saved(DECK)
    if (kept?.pool === this.pool) this.unfinished = kept.deck
  }

  get state() {
    return this.online.draft
  }

  /** All cards of the player, to know whether a deck was made of them. */
  get pool() {
    return this.state.pool.map(c => c.name).sort().join()
  }

  /** Takes the card at this place of the pack. */
  pick(card) {
    return this.act(() => this.online.pick(card))
  }

  /** Plays with this deck from now on. */
  async play({ main }) {
    await this.act(() => this.online.draftDeck(main))
    this.unfinished = null
    this.keep()
  }

  /** Resolves once `state` shows what was done. Until then, the player would see the old pack. */
  async act(work) {
    const { revision } = this.state
    let end
    const shown = new Promise(done => { end = this.online.on('draft', ({ revision: now }) => now !== revision && done()) })
    try {
      await work()
      if (this.state?.revision === revision) await shown
    } finally {
      end()
    }
  }

  /** The place of the card that a bot would take here. */
  get advice() {
    return this.online.draftAdvice().then(a => a.card)
  }

  /** The deck that a bot would build out of these cards. */
  get suggestion() {
    return this.online.draftAdvice().then(a => a.deck)
  }

  keep() {
    save(DECK, this.unfinished && { pool: this.pool, deck: this.unfinished })
  }
}

/** The pages of such a draft. Everybody goes at their own pace, so there is some waiting. */
export class OnlineDraftPage extends DraftPage {
  /**
   * options: as for DraftPage, but what belongs to playing against the bots is not needed. online: the connection.
   * changing: whether the player wants another deck than the one that they have. onDone(): called once the server has their deck.
   * onDraw(): called when this page shows something else.
   */
  constructor(root, { online, ...options }) {
    const drafting = new OnlineDrafting(online)
    super(root, { ...options, drafting, onChange: () => drafting.keep(), say: e => `${(e.problems?.length ? e.problems.map(p => p.message) : [e.message]).map(message => sentence({ message })).join('. ')}.` })
  }

  async finish() {
    // After a second click nothing is done yet.
    if (this.busy) return
    await super.finish()
    if (!this.problem) this.onDone()
  }

  draw() {
    super.draw()
    this.onDraw()
  }

  /** Whether the player works on another deck than the one that the server has. */
  get rebuilds() {
    return this.changing && this.drafting.state.stage !== 'picking'
  }

  /** For whom this player waits, if they have nothing to do. */
  get others() {
    const { stage, seats, pack, deck } = this.drafting.state
    return deck ? people(seats, s => !s.ready) : stage === 'picking' && !pack ? people(seats, s => s.packs) : []
  }

  get mark() {
    return [super.mark, this.others].join()
  }

  get waiting() {
    return `Waiting for ${listed(this.others) || 'the next pack'}…`
  }

  ready() {
    const { others } = this
    return h('div.start.draft-ready', {}, h('h1', {}, this.title),
      h('p', { role: 'status' }, 'Your deck is ready. ', others.length ? `Waiting for ${listed(others)}…` : 'Everybody has one now.'),
      this.list(this.drafting.state.deck), h('div.buttons', {}, this.toChange()))
  }
}

/** What somebody in the draft does at the moment, in a few words. */
export function doing({ stage }, { cards, packs, ready }) {
  if (stage !== 'picking') return ready ? 'ready' : 'builds a deck'
  return packs ? `${packs} ${packs === 1 ? 'pack' : 'packs'} to pick from` : `waits, ${cards} ${cards === 1 ? 'card' : 'cards'}`
}
