// The pages of a draft: taking cards, building the deck, and choosing whom to play against.
// draft.js knows what is allowed, this file only draws it.
import { adviceCredit } from './credits.js'
import { addLands, curve, DECK, listOf } from './draft.js'
import { ask, h, pictureKey, printedColor, symbols, termList } from './view.js'

/** Here a card opens large before it is taken. The same condition as in style.css. */
const SMALL = '(max-width: 820px), (max-height: 480px)'
/** For so long a new pack takes no clicks, in milliseconds. Whoever clicks often does not mean the next one. */
const CALM = 300
/** In this order the cards of a pack lie on the page. Other groups of a set come between them. */
const order = { mythic: 0, rare: 1, guest: 1, uncommon: 2, common: 4, dual: 5, basic: 6 }
/** What a group of a set is called, where its name alone doesn't say it. */
const groups = { dual: 'Land', basic: 'Basic land', guest: 'Special guest' }
const words = { won: 'You won', lost: 'You lost', drawn: 'Nobody won' }
const title = s => s.replace(/^./, c => c.toUpperCase())
const cards = n => `${n} ${n === 1 ? 'card' : 'cards'}`

export class DraftPage {
  /**
   * drafting: see Drafting in draft.js. What it is asked to do may take a while. title: the name of the set.
   * credit: whom the set names for what the bots advise, if it does.
   * cardOf(name): the engine's definition of a card. explain(text): what the words on it mean, as [{name, text}].
   * pictures: a Map from names to {url, artist}, which can still grow. Call `drawSoon` then.
   * onChange(): something to store. onPlay(seat): starts a match against this bot, and can throw.
   * running(): the seat of the bot in a match of this draft that is not over, or null. onGoOn(): goes on with it, and can throw.
   * onLeave(), onNew(): what the buttons do. Without onLeave there is no such button. leave: what it is called.
   * say(error): what the player reads when something did not work.
   */
  constructor(root, options) {
    /** Whether the player still works on a deck that is there already. */
    this.changing = false
    Object.assign(this, { leave: 'Leave', say: e => e.message }, options, { root })
    /** The place of the card in the pack that the player has in mind, and of the one that a bot would take. */
    this.chosen = this.hinted = null
    /** The decks before each change that the player made here. */
    this.earlier = []
    /** Whether a pick or a deck is on its way. */
    this.busy = false
    /** When this pack came. */
    this.opened = -CALM
    this.preview = h('div.preview', { 'aria-live': 'polite' })
    this.draw()
  }

  get small() {
    return matchMedia(SMALL).matches
  }

  /** For new pictures. */
  drawSoon() {
    clearTimeout(this.later)
    // While a game begins, the page has to stay the one that the player left.
    this.later = setTimeout(() => { if (this.page?.isConnected && !this.starting && !document.querySelector('dialog[open]')) this.draw() }, 100)
  }

  /** What has to be drawn anew once it is different. */
  get mark() {
    const { revision, stage, pack } = this.drafting.state
    return [revision, stage, Boolean(pack)].join()
  }

  /** In a draft with others, something happened. Draws only if it changes what this player sees. */
  news() {
    if (this.busy || this.mark === this.drawn) return
    if (this.drafting.state.stage === 'picking') this.forget()
    this.draw()
  }

  draw() {
    const { stage, deck } = this.drafting.state
    this.drawn = this.mark
    const key = this.page?.contains(document.activeElement) ? document.activeElement.dataset.key : null
    const scrolled = this.page?.querySelector('.scrolls')?.scrollTop ?? 0
    const page = stage === 'picking' ? this.picking() : deck && !this.changing ? this.ready() : this.building()
    this.root.replaceChildren(page)
    this.page = page
    const scrolls = page.querySelector('.scrolls')
    if (scrolls) scrolls.scrollTop = scrolled
    if (key) page.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true })
  }

  bar(where, ...buttons) {
    return h('header.draft-bar', {}, h('h1', {}, this.title), h('p', { role: 'status' }, where),
      h('div.buttons', {}, buttons, this.onLeave ? h('button.quiet', { type: 'button', 'data-key': 'leave', onclick: this.onLeave }, this.leave) : null))
  }

  // ---- Cards ----

  /** A card as a picture, or as text until there is one. */
  face(name, kind) {
    const card = this.cardOf(name)
    const picture = this.pictures.get(pictureKey({ name }))
    const image = () => h('img', { src: picture.url, alt: '', draggable: false, decoding: 'sync', onerror: () => { this.pictures.delete(name); this.drawSoon() } })
    const line = [...card.supertypes ?? [], ...card.types ?? []].map(title).join(' ') + (card.subtypes?.length ? ` – ${card.subtypes.join(' ')}` : '')
    return {
      class: picture ? 'pic' : printedColor(card),
      parts: picture ? [kind === 'card' ? h('span.under', {}, name) : null, image()] : [
        h('div.title', {}, h(kind === 'card' ? 'span' : 'strong', {}, name), h('span.cost', {}, symbols(card.cost))),
        h('div.type', {}, line), h(kind === 'card' ? 'span.text' : 'p', {}, symbols(card.text)),
        card.types?.includes('creature') ? h('b.stats', {}, `${card.power}/${card.toughness}`) : null],
    }
  }

  large(name) {
    const face = this.face(name, 'big')
    return [h(`div.big.${face.class}`, {}, face.parts), termList(this.explain(this.cardOf(name).text ?? ''))].filter(Boolean)
  }

  /** Shows a card beside the others. Without a name it shows the one that the player has in mind. */
  lookAt(name) {
    const { pack } = this.drafting.state
    this.looked = name ?? pack?.[this.chosen]?.name ?? null
    this.preview.replaceChildren(...this.looked ? this.large(this.looked) : [h('p.hint', {}, 'Point at a card to read it here.')])
  }

  /** What makes a name in a list show its card. */
  reads(name) {
    const show = () => { if (!this.small) this.lookAt(name) }
    return { onmouseenter: show, onfocus: show }
  }

  /** Opens a card on a small screen. answers: as in `ask`. Resolves to the answer, or null. */
  read(name, answers = []) {
    return new Promise(done => {
      let answer = null
      const box = h('dialog.card-window', { 'aria-label': name, onclose: () => { box.remove(); done(answer) } }, this.large(name),
        h('div.buttons', {}, answers.map(([label, value]) => h('button.main', { type: 'button', onclick: () => { answer = value; box.close() } }, label)),
          h('button.quiet', { type: 'button', onclick: () => box.close() }, 'Back')))
      document.body.append(box)
      box.showModal()
      // The focus is on a button below the card. Its name and cost come first.
      box.scrollTop = 0
    })
  }

  // ---- Taking cards ----

  picking() {
    const { round, rounds, pick, passes_to, seats, pack, pool } = this.drafting.state
    const own = h('section.pool', { 'aria-label': 'Your cards' }, h('h2', {}, `Your cards: ${pool.length}`), this.columns(pool))
    if (!pack) {
      this.lookAt(this.looked)
      return h('div.draft', {}, this.bar(this.waiting), h('div.scrolls', {}, own), h('aside', {}, this.preview))
    }
    const places = pack.map((c, i) => ({ ...c, i })).sort((a, b) => (order[a.sheet] ?? 3) - (order[b.sheet] ?? 3) || a.i - b.i)
    const { name } = pack[this.chosen] ?? {}
    const take = h('button.main.take', { type: 'button', 'data-key': 'take', disabled: !name, onclick: () => this.take(this.chosen) }, name ? `Take ${name}` : 'Choose a card')
    const hint = h('button.quiet', { type: 'button', 'data-key': 'hint', title: 'Marks the card that a bot would take here', onclick: () => this.hint() }, 'Hint')
    this.lookAt(name)
    return h('div.draft', {},
      this.bar(`Pack ${round} of ${rounds}, card ${pick} of ${pick + pack.length - 1}. ${pack.length > 1 ? `The rest goes ${round % 2 ? 'left' : 'right'}, to ${seats[passes_to].name}.` : ''}`, take, hint),
      h('div.scrolls', {},
        this.problem ? h('p.problem', { role: 'alert' }, this.problem) : null,
        h('div.pack', { role: 'group', 'aria-label': 'The cards in this pack' }, places.map(c => this.toTake(c))),
        own, adviceCredit(this.credit)),
      h('aside', {}, this.preview))
  }

  toTake({ name, sheet, i }) {
    const face = this.face(name, 'card')
    return h('div', {},
      h(`button.card.${face.class}${i === this.chosen ? '.aim' : ''}`, {
        type: 'button', 'data-key': `pack ${i}`, 'aria-label': name, 'aria-pressed': String(i === this.chosen), ...this.reads(name), onmouseleave: () => this.lookAt(),
        onclick: () => this.click(i),
      }, face.parts),
      h('small', {}, groups[sheet] ?? title(sheet), i === this.hinted ? h('b', {}, 'A bot takes this') : null))
  }

  /** What the player reads while there is no pack for them. */
  get waiting() {
    return 'Waiting for the next pack…'
  }

  async hint() {
    const { mark } = this
    try {
      const card = await this.drafting.advice
      // Meanwhile it can be another pack.
      if (this.mark !== mark) return
      this.hinted = card
      this.problem = ''
    } catch (e) {
      this.problem = this.say(e)
    }
    this.draw()
    this.page.querySelector(`[data-key="pack ${this.hinted}"]`)?.parentElement.scrollIntoView({ block: 'nearest' })
  }

  /** A first click chooses a card, and a second one takes it. */
  async click(i) {
    if (performance.now() - this.opened < CALM) return
    const { mark } = this
    if (this.small) {
      if (await this.read(this.drafting.state.pack[i].name, [['Take it', true]]) && this.mark === mark) this.take(i)
    } else if (this.chosen === i) this.take(i)
    else {
      this.chosen = i
      this.draw()
    }
  }

  /** For another pack. */
  forget() {
    this.chosen = this.hinted = null
    this.opened = performance.now()
  }

  async take(i) {
    if (this.busy) return
    this.busy = true
    try {
      await this.drafting.pick(i)
      this.problem = ''
      this.forget()
    } catch (e) {
      this.problem = this.say(e)
    }
    this.busy = false
    this.onChange()
    this.draw()
    this.page.querySelector('.scrolls')?.scrollTo(0, 0)
  }

  /** What the player has, by cost. */
  columns(pool) {
    const count = new Map()
    for (const { name } of pool) count.set(name, (count.get(name) ?? 0) + 1)
    const all = [...count].map(([name, n]) => ({ name, n, at: curve([[name, 1]], this.cardOf).indexOf(1) }))
    const labels = ['0–1', '2', '3', '4', '5', '6+', 'Lands']
    const inColumn = i => all.filter(c => c.at === (i === 6 ? -1 : i)).sort((a, b) => a.name.localeCompare(b.name))
    return h('div.columns', {}, labels.map((label, i) => {
      const own = inColumn(i)
      return h('div', {}, h('h3', {}, label, own.length ? h('b', {}, own.reduce((n, c) => n + c.n, 0)) : null),
        own.map(({ name, n }) => h(`button.taken.${printedColor(this.cardOf(name))}`, {
          type: 'button', 'data-key': `mine ${name}`, ...this.reads(name), onmouseleave: () => this.lookAt(), onclick: () => { if (this.small) this.read(name) },
        }, n > 1 ? `${n} ${name}` : name)))
    }))
  }

  // ---- Building the deck ----

  building() {
    const { drafting, cardOf } = this
    this.side ??= drafting.building(cardOf)
    const { side } = this
    const size = side.size('main')
    const main = side.deck.main
    const lands = main.reduce((n, [name, m]) => n + (cardOf(name)?.types?.includes('land') ? m : 0), 0)
    const button = (key, label, work, more) => h('button.quiet', { type: 'button', 'data-key': key, onclick: () => this.change(work), ...more }, label)
    const counts = curve(main, cardOf)
    const most = Math.max(...counts, 1)
    this.lookAt(this.looked)
    return h('div.draft.side', {},
      this.bar(size ? `${cards(size)}: ${size - lands} spells and ${lands} lands${size < DECK ? `. ${DECK - size} more to go` : ''}` : `Choose about 23 of your cards, and lands for the rest up to ${DECK}.`,
        h('button.main.take', { type: 'button', 'data-key': 'done', disabled: size < DECK, onclick: () => this.finish() }, 'Play with this deck')),
      h('div.scrolls', {},
        h('div.fields', {},
          button('suggest', 'Build it for me', async () => drafting.take(side, await drafting.suggestion), { title: 'The deck that a bot would build out of your cards. You can change it afterwards' }),
          button('lands', 'Add the lands', () => addLands(side, cardOf) || (size < DECK ? 'Choose your other cards first, so that it is clear which lands they need.' : `There are ${DECK} other cards already, so there is no room for lands.`),
            { title: `Basic lands up to ${DECK} cards, in the colours that your cards need` }),
          button('clear', 'Take everything out', () => side.reset(), { disabled: !size }),
          h('button.quiet', { type: 'button', 'data-key': 'undo', disabled: !this.earlier.length, title: 'Takes back the last change of your deck', onclick: () => this.undo() }, 'Undo'),
          h('ol.curve', { 'aria-label': 'Your cards by cost' }, counts.map((n, i) => h('li', { title: `${cards(n)} for ${['0 or 1', 2, 3, 4, 5, '6 or more'][i]} mana` }, h('i', { style: `height:${Math.round(n / most * 30)}px` }), h('small', {}, ['0–1', 2, 3, 4, 5, '6+'][i]))))),
        h('p.problem', { role: 'alert' }, this.problem ?? ''),
        h('div.both', {}, this.part('main', 'Your deck', size), this.part('sideboard', 'Not in it', side.size('sideboard'))),
        adviceCredit(this.credit)),
      h('aside', {}, this.preview))
  }

  /** Changes the deck and stores it. work(): does it, and can return the words for why nothing is different. */
  async change(work) {
    const before = this.side.deck
    try {
      const said = await work()
      this.problem = typeof said === 'string' ? said : ''
    } catch (e) {
      this.problem = this.say(e)
    }
    if (!this.side) return
    if (JSON.stringify(before) !== JSON.stringify(this.side.deck)) {
      this.earlier.push(before)
      this.remember()
    }
    this.draw()
  }

  undo() {
    this.side.take(this.earlier.pop())
    this.problem = ''
    this.remember()
    this.draw()
  }

  remember() {
    this.drafting.unfinished = this.side.deck
    this.onChange()
  }

  /** A click moves a card to the other side. */
  part(part, label, size) {
    const { side } = this
    const rows = side.rows(part).map(g => ({ ...g, cards: g.cards.filter(c => c.n) })).filter(g => g.cards.length)
    const row = ({ name, n, card }) => h('button.swap', {
      type: 'button', 'data-key': `${part} ${name}`, 'aria-label': `${n} ${name}. ${part === 'main' ? 'Take one out' : 'Put one into your deck'}`, ...this.reads(name),
      onclick: () => this.change(() => side.move(name, part)),
    }, h('b', {}, n), h('span.name', {}, name), h('span.cost', {}, symbols(card?.cost)), this.small ? h('span.read', { title: 'Read it', onclick: e => { e.stopPropagation(); this.read(name) } }, '?') : null)
    return h(`section.${part}`, { 'aria-label': label }, h('h3', {}, label, h('b', {}, size)),
      part === 'main' ? h('div.free', {}, side.free.map(name => h('button.quiet', { type: 'button', 'data-key': `add ${name}`, onclick: () => this.change(() => side.add(name)) }, `+ ${name}`))) : null,
      rows.length ? h('div.rows', {}, rows.map(g => h('div.kind', {}, h('div', {}, h('h4', {}, `${g.label} ${g.cards.reduce((n, c) => n + c.n, 0)}`), row(g.cards[0])), g.cards.slice(1).map(row)))) : h('p.small', {}, 'Nothing.'))
  }

  async finish() {
    if (this.busy) return
    this.busy = true
    try {
      await this.drafting.play(this.side.deck)
    } catch (e) {
      this.problem = this.say(e)
      return this.draw()
    } finally {
      this.busy = false
    }
    this.side = null
    this.problem = ''
    this.earlier = []
    this.changing = false
    this.onChange()
    this.draw()
  }

  // ---- Playing ----

  ready() {
    const { others, state: { deck } } = this.drafting
    const length = h('select', { name: 'best_of', onchange: () => { this.drafting.best_of = Number(length.value); this.onChange() } },
      [[1, 'one game'], [3, 'best of three']].map(([value, label]) => h('option', { value, selected: value === this.drafting.best_of }, label)))
    const running = others.find(o => o.seat === this.running())
    const next = running ?? others.find(o => !o.result) ?? others[0]
    const go = o => h(`button.${o === next ? 'main' : 'quiet'}`, {
      type: 'button', 'data-key': `play ${o.seat}`, 'aria-label': `${o === running ? 'Go on with your match' : 'Play'} against ${o.name}`, onclick: () => start(o),
    }, o === running ? 'Go on' : o.result ? 'Play again' : 'Play')
    const start = async o => {
      if (running && o !== running && !await ask(`Leave your match against ${running.name}?`, 'It is not over yet, and it is gone when another one begins.', [[`Play against ${o.name}`, true]])) return
      this.starting = true
      for (const b of this.page.querySelectorAll('button')) b.disabled = true
      try {
        await (o === running ? this.onGoOn() : this.onPlay(o.seat))
        this.problem = ''
      } catch (e) {
        this.problem = e.message
      }
      this.starting = false
      if (this.page.isConnected) this.draw()
    }
    const won = others.filter(o => o.result === 'won').length
    const played = others.filter(o => o.result).length
    return h('div.start.draft-ready', {}, h('h1', {}, this.title),
      h('p', {}, played ? `You have beaten ${won} of ${others.length}. ` : 'Your deck is ready. ', 'The bots play with what they took themselves.'),
      h('label', {}, 'Match ', length),
      h('ul.rivals', {}, others.map(o => h(`li${o.result ? `.${o.result}` : ''}`, {}, h('strong', {}, o.name), h('span', {}, o === running ? 'Not over yet' : words[o.result] ?? 'Not played yet'), go(o)))),
      h('p.problem', { role: 'alert' }, this.problem ?? ''),
      this.list(deck),
      h('div.buttons', {},
        this.toChange(),
        h('button.quiet', { type: 'button', onclick: this.onLeave }, 'Leave'),
        h('button.quiet', { type: 'button', onclick: this.onNew }, 'New draft')))
  }

  list(deck) {
    return h('details.more', {}, h('summary', {}, 'Your deck as a list'), h('textarea', { rows: 14, readOnly: true, 'aria-label': 'Your deck as a list', value: listOf(deck) }))
  }

  toChange() {
    return h('button.quiet', { type: 'button', 'data-key': 'change', onclick: () => { this.changing = true; this.side = null; this.problem = ''; this.draw() } }, 'Change my deck')
  }
}
