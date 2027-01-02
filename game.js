// Runs one game through the engine's JSON messages (engine/docs/SESSION.md).
// Nothing here knows about the page, so another interface can reuse it.
import { aimsAt, attackersOf, listed, losses, News, whyOut } from './news.js'

/** "priority" or {"pay_mana": {...}} both become [name, details]. */
export function kindOf(decision) {
  const k = decision.kind
  return typeof k === 'string' ? [k, {}] : Object.entries(k)[0]
}

/** The same for a choice: "pass" or {"cast": 12}. */
export function choiceOf(option) {
  const c = option.choice
  return typeof c === 'string' ? [c, null] : Object.entries(c)[0]
}

/** Id of the card an option is about, if any. */
export function objectOf(option) {
  const [kind, v] = choiceOf(option)
  switch (kind) {
    case 'play_land': case 'cast': case 'object': return v
    case 'activate': case 'tap_for_mana': case 'help': case 'cast_as': case 'play_land_as': case 'special': case 'door': return v.object
    case 'attack': return v.attacker
    case 'block': return v.blocker
    case 'target': return v.object
  }
}

/** What a new player starts with: see autoChoice. The last two are for the page. */
export const defaults = {
  stops: 'useful', stopAt: { mine: [], theirs: [] }, endTurn: true, hits: true, fullControl: false, autoPay: true, delay: 400,
  reasons: false, sounds: true, panel: true, explain: true,
}

/** The steps of a turn, in order. */
export const steps = [
  'untap', 'upkeep', 'draw', 'precombat_main', 'begin_combat', 'declare_attackers', 'declare_blockers',
  'first_strike_damage', 'combat_damage', 'end_combat', 'postcombat_main', 'end', 'cleanup',
]

/**
 * From this number on, cards come from the rules and not from a pack: what a face-down card looks like, emblems,
 * the monarch, speed and so on. See `CardId::BUILT_IN` in the engine.
 */
export const BUILT_IN = 2 ** 28 - 64

/**
 * The definition of a card, or of one of its sides. The highest bits of a card number say which
 * side is up: 0 is the card itself, 1 the first of its `faces`. `read` finds a card by the rest.
 */
export function definitionOf(number, read) {
  const front = number & 0xfffffff
  // The name and the text of the others stand in the view. Nobody asks for them here.
  if (front >= BUILT_IN) return { name: '', types: ['creature'], power: 2, toughness: 2, text: 'Face down.' }
  const card = read(front)
  return card.faces?.[(number >>> 28) - 1] ?? card
}

/**
 * The words of each of `count` modes, from a text such as "When this enters: choose 1: draw 1; or gain 4 life. Flying."
 * Empty if they can't be told apart. Without a `count`, as many as there are.
 */
export function modesIn(text, count) {
  const [, all] = /\bchooses? [^:]*: (.*)/is.exec(text ?? '') ?? []
  const parts = all?.split('; or ') ?? []
  if (parts.length < 2 || parts.length !== (count ?? parts.length)) return []
  // After the last one, the text of the card can go on.
  parts.push(parts.pop().replace(/\.(\s.*)?$/s, ''))
  return parts.map(p => p.replace(/^./, c => c.toUpperCase()))
}

/** Where the game is on the way to `skip`: "before", "there", or "past" it. */
export function progress(view, skip) {
  if (skip?.turn !== view.turn) return 'past'
  if (!skip.step) return 'before'
  const left = steps.indexOf(skip.step) - steps.indexOf(view.step)
  return left > 0 ? 'before' : left ? 'past' : 'there'
}

/**
 * The steps of a combat in which players can act, and what the button to go on says there. They count only while there is
 * a fight: from the beginning of combat, and after that only if something attacks.
 */
const inCombat = {
  begin_combat: 'Go to attackers', declare_attackers: 'Go to blocks', declare_blockers: 'Go to damage',
  first_strike_damage: 'Go to damage', combat_damage: 'Go to end of combat', end_combat: 'End combat',
}

/** What the button to go on says in this step of a fight, or undefined if there is none. */
export const onwards = ({ step, attacked, combat }) =>
  // Older servers only tell about attackers that are still there.
  (step === 'begin_combat' || attacked || combat?.length ? inCombat[step] : undefined)

/** The creatures of this seat that attack or block. */
export const fighters = (view, seat, combat = view.combat) => view.battlefield.filter(c =>
  c.now.controller === seat && combat.some(a => a.attacker === c.id || a.blockers.includes(c.id)))

/** The questions that the player answers with a plan, see `planned` in AnyTable. */
const fights = { declare_attackers: 'attack', declare_blockers: 'block' }
const fighterOf = ({ choice }) => choice.attack?.attacker ?? choice.block?.blocker

const inWords = n => ['no', 'one', 'two', 'three', 'four', 'five', 'six'][n] ?? n

/** What is wrong with so many blockers for this attacker, or ''. */
function wrongBlock({ blockers: { length }, min_blockers: least = 1, max_blockers: most = Infinity }) {
  if (length < least) return `can only be blocked by ${inWords(least)} or more creatures together`
  return length > most ? `can't be blocked by more than ${inWords(most)} creature${most === 1 ? '' : 's'}` : ''
}

const find = (options, name) => options.find(o => o.choice === name)

/**
 * The option to take without asking the player, or undefined to ask.
 * The rules offer a decision at every step; most of them are not interesting.
 *
 * settings.stops: "useful" | "possible" | "always"
 * settings.stopAt: {mine, theirs}, steps where the player always wants to be asked, in their
 * own turns and in the turns of others
 * settings.endTurn: the player ends their own turn, also if there is nothing left to use
 * settings.hits: show what others aim at the player, also if there is no answer to it
 * settings.fullControl: ask everything, except how to pay mana
 * settings.autoPay: let the engine pay mana costs, unless it costs life; "always" even then
 * skip: {turn, step}, the step the player wants to go on to. Without `step`,
 * the player skips the rest of that turn.
 * tapped: whether the player tapped something for mana in this step, before there was anything to pay
 */
export function autoChoice(state, settings, skip, tapped = false) {
  const { decision, view } = state
  // The player whose decision it is, also if somebody else makes it.
  const seat = decision.acts_for ?? state.seat
  const { options } = decision
  const [kind, info] = kindOf(decision)
  const way = progress(view, skip)
  const skipping = way === 'before'

  if (kind === 'pay_mana') return settings.autoPay === 'always' || (settings.autoPay && !info.life) ? find(options, 'auto_pay') : undefined
  if (settings.fullControl) return undefined
  const stop = settings.stopAt?.[view.active === state.seat ? 'mine' : 'theirs'].includes(view.step)
  if (kind === 'declare_attackers' && skipping && !stop) return find(options, 'done')
  // Nothing to decide, but the player has to see the cards that an effect shows.
  if (kind === 'look') return undefined
  const shows = settings.hits && !skipping
  if (kind === 'declare_blockers' && shows && attackersOf(view, seat).length) return undefined
  if (kind !== 'priority') {
    return options.length === 1 && options[0].choice === 'done' ? options[0] : undefined
  }

  const pass = find(options, 'pass')
  const canAct = options.some(o => !['pass', 'tap_for_mana'].includes(choiceOf(o)[0]))
  const top = view.stack.at(-1)
  const theirs = top && top.controller !== seat
  // No step ends before everybody has passed on an empty stack, so this misses none.
  if (stop && !top) return undefined
  // Mana that is lost at the end of the step should not go without a word.
  const leaves = view.players?.[seat].mana_leaves?.some(n => n)
  const loses = !top && canAct && leaves
  if (skipping) return theirs && canAct || loses ? undefined : pass
  if (settings.stops === 'always' || way === 'there' || loses || tapped && leaves) return undefined
  if (settings.endTurn && !top && view.active === seat && view.step === 'postcombat_main') return undefined
  if (theirs && shows && aimsAt(top, view, seat)) return undefined
  if (!canAct) return pass
  if (settings.stops === 'possible') return undefined

  if (top) return theirs ? undefined : pass
  const useful = view.active === seat ? ['precombat_main', 'postcombat_main'] : ['end']
  return useful.includes(view.step) || onwards(view) ? undefined : pass
}

/** A player or a permanent, as a key for the shares of `toShare`. */
export const placeOf = ({ player, object }) => (player === undefined ? object : `p${player}`)

/**
 * Moves one damage to this place (by: 1) or away from it (by: -1). The other side of that is whoever can spare it
 * best, or needs it most. Returns the new shares, or null if the rules don't allow them.
 */
export function shift({ to, need, over }, shares, place, by) {
  const others = to.filter(p => p !== place)
  const spare = p => (need.has(p) ? shares.get(p) - need.get(p) : Infinity)
  const order = others.toSorted((a, b) => (spare(a) === spare(b) ? 0 : spare(b) - spare(a)))
  const [from, where] = by > 0
    ? [order.find(p => shares.get(p)), place]
    : [place, others.find(p => spare(p) < 0) ?? others.find(p => !need.has(p)) ?? order.at(-1)]
  if (!from || !where || !shares.get(from)) return null
  const moved = new Map(shares).set(from, shares.get(from) - 1).set(where, shares.get(where) + 1)
  // Nothing gets past the creatures in the way before each of them has what destroys it.
  const past = over || to.some(p => !need.has(p) && moved.get(p))
  return past && [...need].some(([p, n]) => moved.get(p) < n) ? null : moved
}

/** What the view can ask a table, whether the game runs on this computer or on a server. */
export class AnyTable {
  withNames(text, names = this.state.names) {
    return text.replace(/Player (\d+)/g, (all, n) => names[n - 1] ?? all).replace(/ #\d+/g, '')
  }

  /** What happened since the player's last turn, and what the page has not shown yet: [{text, event}]. */
  news = null
  fresh = []

  /** Who is out of the game, by seat: {reason, turn}, with the engine's word for the reason. */
  outs = new Map()
  turnNow = 0

  /** Something that hit the player, in a sentence. The game waits until they have read it, see `goOn`. */
  hit = null
  goOn() {}

  /** Whether the player tapped something for mana in this step, before there was anything to pay. */
  tappedIn = null
  get tapped() {
    const { view } = this.state
    return this.tappedIn === `${view.turn} ${view.step}`
  }

  /** The match of several games that this game belongs to, or null: see "Matches" in engine/docs/SESSION.md. */
  get match() {
    return this.state?.match ?? null
  }

  /** Between two games of a match: what the next one waits for, or null. */
  get between() {
    return this.match?.next ?? null
  }

  /** Whether the next game of the match waits for the player, who can change their deck first. See `nextGame`. */
  get nextIsMine() {
    return Boolean(this.between) && !this.watching && !this.between.ready[this.state.seat]
  }

  /**
   * After a game, what there is to see of the cards that nobody played, for each player, or null: see "After the game" in
   * engine/docs/SESSION.md. {seat, name, mine, bot, shown, hand, next, left}, where `hand` has the numbers of the cards
   * once everybody may see them, and `next` those that came off the library since. `left` is how many are still there.
   */
  get after() {
    const { after, names, seat: me, view } = this.state ?? {}
    if (!view?.result || !after?.length) return null
    return after.map(({ hand, next = [], left, shown }, seat) => ({
      seat, name: names[seat], mine: seat === me && !this.isBot(seat), bot: this.isBot(seat), shown, hand: shown && hand ? hand : null, next, left,
    }))
  }

  /** Writes down who shows their hand in this update, and did not in the one `before`. */
  hearShown({ after = [], names }, before) {
    for (const [seat, { shown }] of after.entries()) {
      if (shown && !before?.after?.[seat]?.shown) this.log.push(`${names[seat]} shows their hand`)
    }
  }

  /** Forgets what was only about the game before. Comes before the first events of a new one. */
  newGame({ game }) {
    this.news = null
    this.mulligans = 0
    this.outs.clear()
    this.turnNow = 0
    this.skip = null
    this.letting = new Set()
    this.tappedIn = null
    this.log.push(`--- Game ${game} ---`)
  }

  /** Writes down what happened. names: the players' names at that time. */
  hear(all, seat, names) {
    // A server could send anything.
    const events = all.filter(({ text, event }) => typeof event?.type === 'string' && ['string', 'undefined'].includes(typeof (text ?? undefined)))
    this.news ??= new News(seat)
    this.news.add(events)
    this.fresh.push(...events)
    for (const { event: e } of events) {
      if (e.type === 'turn_began') this.turnNow = e.turn
      if (e.type === 'mulligan' && e.player === seat) this.mulligans++
      if (e.type === 'player_lost') this.outs.set(e.player, { reason: e.reason, turn: this.turnNow })
    }
    const words = ({ text, event: e }) => (e.type === 'player_lost' ? `Player ${e.player + 1} ${whyOut(e.reason)}` : text)
    const lines = events.map(words).filter(Boolean).map(line => this.withNames(line, names))
    this.log.push(...lines)
    return lines.length > 0
  }

  /**
   * What the player doesn't want to be asked again in this game: for the abilities of their permanents with these names
   * in the turns of others, and about optional effects, by `effectAsked`: {answer, about}.
   */
  quiet = new Set()
  always = new Map()

  /** Optional effects that the player has decided on, by `effectAsked`. */
  decided = new Set()

  /** Whose optional effect the player decides on, as a text that is the same every time, or null. */
  get effectAsked() {
    const { decision } = this.state
    const [kind, { source, triggered, cost, effects, then }] = decision ? kindOf(decision) : ['', {}]
    if (!triggered || decision.acts_for !== undefined || !['may', 'may_pay'].includes(kind)) return null
    return JSON.stringify([this.state.view.battlefield.find(c => c.id === source)?.now.name, cost, effects ?? then])
  }

  /** Whether the player has decided on the same effect before, so that it may always get that answer. */
  get decidedBefore() {
    return this.myTurnToChoose && this.decided.has(this.effectAsked)
  }

  /** The question on the table without the permanents that have these names. */
  without(names) {
    const { decision, view, seat } = this.state
    const mine = view.active === seat || decision.acts_for !== undefined
    const top = view.stack.at(-1)
    // What aims at the player is worth a question, whatever they can do about it.
    if (!names.size || mine || kindOf(decision)[0] !== 'priority' || (top && top.controller !== seat && aimsAt(top, view, seat))) return this.state
    const quiet = new Set(view.battlefield.filter(c => names.has(c.now.name)).map(c => c.id))
    return { ...this.state, decision: { ...decision, options: decision.options.filter(o => !quiet.has(objectOf(o))) } }
  }

  /** The answer to the question on the table that the player has given for good, or undefined. */
  get quietOption() {
    const { decision } = this.state
    if (!decision || this.settings.fullControl) return undefined
    const always = this.always.get(this.effectAsked)
    if (always) return find(decision.options, always.answer)
    const state = this.without(this.quiet)
    return state === this.state ? undefined : autoChoice(state, this.settings, this.skip, this.tapped)
  }

  /** The ids of what the player lets resolve one after the other, see `resolveAll`. */
  letting = new Set()

  /** What lies on top of the stack in a row and is the same each time, such as four times the same trigger. */
  get inARow() {
    const { decision, view: { stack } } = this.state
    if (!this.myTurnToChoose || kindOf(decision)[0] !== 'priority' || !find(decision.options, 'pass')) return []
    const key = ({ controller, kind, name, parts }) => JSON.stringify([controller, kind, name, parts?.map(p => p.effects)])
    const first = stack.findLastIndex(s => key(s) !== key(stack.at(-1))) + 1
    return stack.slice(first).reverse()
  }

  /** Lets all of these resolve, until something else comes up. */
  resolveAll() {
    const all = this.inARow
    if (all.length < 2) return undefined
    this.letting = new Set(all.map(s => s.id))
    return this.choose(this.lettingOption)
  }

  /** The answer to the question on the table while the player lets things resolve, or undefined. */
  get lettingOption() {
    const { decision, view: { stack } } = this.state
    if (!this.letting.size || !decision || kindOf(decision)[0] !== 'priority') return undefined
    const last = stack.findLastIndex(s => this.letting.has(s.id))
    // The player's own triggers that come of it go along, if they aim at nothing.
    const quiet = s => s.kind === 'triggered' && !s.targets.length && s.controller === this.state.seat
    if (last >= 0 && stack.slice(last + 1).every(quiet)) return find(decision.options, 'pass')
    this.letting = new Set()
    return undefined
  }

  /** The permanents that are the only reason for this question, by name. */
  get hushed() {
    if (!this.myTurnToChoose || this.settings.fullControl) return []
    const { view, decision } = this.state
    const used = new Set(decision.options.filter(o => !o.choice.tap_for_mana).map(objectOf))
    const names = new Set(view.battlefield.filter(c => used.has(c.id) && c.now.name).map(c => c.now.name))
    const state = this.without(new Set([...this.quiet, ...names]))
    return state !== this.state && autoChoice(state, this.settings, this.skip, this.tapped) ? [...names].filter(n => !this.quiet.has(n)) : []
  }

  /** No more questions because of `hushed`, and none now. */
  hush() {
    const names = this.hushed
    if (!names.length) return undefined
    for (const name of names) this.quiet.add(name)
    this.log.push(`You are no longer asked for ${listed(names)} in the turns of others.`)
    return this.choose(this.quietOption)
  }

  /** Answers the question about an optional effect, now and whenever it comes again. */
  decideFrom(option) {
    const key = this.effectAsked
    const { source } = kindOf(this.state.decision)[1]
    const about = this.nameIn(this.state.view, source, 'an ability')
    this.always.set(key, { answer: option.choice, about: `${about}: always ${option.choice}` })
    return this.choose(option)
  }

  /** What the player is not asked about, in words. */
  get unasked() {
    return [...this.quiet, ...[...this.always.values()].map(a => a.about)]
  }

  askAgain() {
    this.quiet.clear()
    this.always.clear()
  }

  /** Who attacks or blocks whom, as far as the player has made up their mind: see `planned`. */
  plan = { question: null, choices: [] }

  /** Which attack or which blocks the player has to declare, as a text that tells one such question from another, or null. */
  get fightAsked() {
    const { decision, view } = this.state
    const kind = decision && kindOf(decision)[0]
    return fights[kind] ? `${view.turn} ${kind} ${decision.acts_for ?? ''}` : null
  }

  /**
   * The attacks or blocks that the player has planned, as options of this question. The engine hears of
   * one creature after the other and never gives one back, so it hears nothing of them before `fight`.
   */
  get planned() {
    const { question, choices } = this.plan
    if (!choices.length || question !== this.fightAsked) return []
    const offered = new Map(this.state.decision.options.map(o => [JSON.stringify(o.choice), o]))
    return choices.map(c => offered.get(c)).filter(Boolean)
  }

  set planned(options) {
    this.plan = { question: this.fightAsked, choices: options.map(o => JSON.stringify(o.choice)) }
  }

  /** The fights that the engine knows, together with the planned ones. */
  get combat() {
    const { combat } = this.state.view
    const choices = this.planned.map(o => o.choice)
    if (!choices.length) return combat
    const attacks = choices.filter(c => c.attack).map(c => ({ ...c.attack, blockers: [], blocked: false }))
    return [...combat, ...attacks].map(a => ({
      ...a, blockers: [...a.blockers, ...choices.filter(c => c.block?.attacker === a.attacker).map(c => c.block.blocker)],
    }))
  }

  /** Plans this attack or block, or takes it back. What the same creature was to do before is forgotten. */
  toggleFight(option) {
    if (!this.myTurnToChoose || this.busy) return
    const { planned } = this
    const others = planned.filter(o => fighterOf(o) !== fighterOf(option))
    this.planned = planned.includes(option) ? others : [...others, option]
    this.error = null
    this.onChange(this)
  }

  /** Takes back what was planned last, or everything. */
  unplan(everything = false) {
    if (this.busy || !this.planned.length) return
    this.planned = everything ? [] : this.planned.slice(0, -1)
    this.error = null
    this.onChange(this)
  }

  /**
   * The fight that the engine can look ahead at: {plan} for what the player has in mind, {} for the fight as it stands, or
   * null without one. See `foresee`.
   */
  get fightAhead() {
    const { view } = this.state
    if (!this.myTurnToChoose || view.result) return null
    if (this.fightAsked) {
      const plan = this.planned.map(({ choice: { attack, block } }) => (attack
        ? { creature: attack.attacker, against: attack.defender } : { creature: block.blocker, against: { object: block.attacker } }))
      return plan.length || view.combat.length ? { plan } : null
    }
    // In the middle of a spell or a trigger, the engine can't look ahead.
    if (kindOf(this.state.decision)[0] !== 'priority') return null
    return view.combat.length && ['declare_attackers', 'declare_blockers', 'first_strike_damage'].includes(view.step) ? {} : null
  }

  /** The attacks that are left to plan. Empty when the player has to say what to attack. */
  get attacks() {
    if (!this.myTurnToChoose || !this.fightAsked) return []
    const all = this.state.decision.options.filter(o => o.choice.attack)
    const goals = new Set(all.map(o => JSON.stringify(o.choice.attack.defender)))
    const { planned } = this
    return goals.size === 1 ? all.filter(o => !planned.includes(o)) : []
  }

  /** With several opponents, whom several creatures could attack together: [{player, options}]. */
  get allAt() {
    if (!this.myTurnToChoose || !this.fightAsked || this.attacks.length) return []
    const { planned } = this
    const by = new Map()
    for (const o of this.state.decision.options) {
      const player = o.choice.attack?.defender.player
      if (player !== undefined) by.set(player, [...by.get(player) ?? [], o])
    }
    if (by.size < 2) return []
    return [...by].map(([player, options]) => ({ player, options })).filter(({ options }) => options.length > 1 && options.some(o => !planned.includes(o)))
  }

  /** Plans to attack with everything, or with these `options` and nothing else for the same creatures. */
  pickAll(options = this.attacks) {
    if (this.busy) return
    const these = new Set(options.map(fighterOf))
    this.planned = [...this.planned.filter(o => !these.has(fighterOf(o))), ...options]
    this.error = null
    this.onChange(this)
  }

  /** Whether the player can begin the fight now: with what is planned, or with nobody. */
  get canFight() {
    return this.myTurnToChoose && this.fightAsked !== null
      && Boolean(this.planned.length || find(this.state.decision.options, 'done'))
  }

  /** Attacks or blocks as planned. If the rules want something else, the player goes on from there. */
  fight() {
    if (!this.canFight || this.busy) return
    const blocks = this.planned.some(o => o.choice.block) ? this.combat.filter(a => a.blockers.length) : []
    // The engine would take the first blockers, and then insist on more of them or refuse one.
    const wrong = blocks.find(wrongBlock)
    if (wrong) {
      this.error = `${this.creatures([wrong.attacker])} ${wrongBlock(wrong)}`
      return this.onChange(this)
    }
    return this.answerAll(this.asPlanned())
  }

  /** An option for each of them, for `answerAll`, and the one that ends the question. */
  * asPlanned() {
    const question = this.fightAsked
    const verb = fights[kindOf(this.state.decision)[0]]
    const asked = () => this.fightAsked === question
    let steps = this.planned
    if (verb === 'block') {
      // An attacker that only several can block has to get them one right after the other.
      const attackers = [...new Set(steps.map(o => o.choice.block.attacker))]
      steps = attackers.flatMap(id => steps.filter(o => o.choice.block.attacker === id))
    }
    const used = []
    const left = []
    for (const step of steps) {
      // The game may be late, if it runs on a server. Then the rest stays planned.
      if (asked() && !this.myTurnToChoose) return
      const option = asked() && this.state.decision.options.find(o => JSON.stringify(o.choice) === JSON.stringify(step.choice))
      if (option) yield option
      ;(option ? used : left).push(fighterOf(step))
    }
    if (asked()) {
      if (!this.myTurnToChoose) return
      const { options } = this.state.decision
      const done = find(options, 'done')
      // Few creatures can block twice. The player hears of it once.
      const again = options.map(fighterOf).filter(id => used.includes(id))
      const short = this.combat.find(a => a.blockers.length && options.every(o => o.choice.block?.attacker === a.attacker))
      if (done && !left.length && !again.length) yield done
      else if (left.length) this.error = `${this.creatures(left)} can't ${verb} like this together with the others`
      else if (done) this.error = `${this.creatures(again)} can block one more attacker, if you like`
      else if (short) this.error = `${this.creatures([short.attacker])} needs more blockers`
      else this.error = `Somebody else has to ${verb} as well`
    } else if (left.length) {
      this.log.push(`${this.creatures(left)} could not ${verb} as well.`)
    }
    if (!asked()) this.planned = []
  }

  /** How the match stands: "You lead 1 to 0 in the best of three". */
  get standing() {
    const { match, state: { seat, names } } = this
    const [a, b] = match.wins
    const at = `${Math.max(a, b)} to ${Math.min(a, b)}`
    const best = `in the best of ${inWords(match.best_of)}`
    if (a === b) return `It is ${at} ${best}`
    const ahead = a > b ? 0 : 1
    const you = ahead === seat && !this.watching
    if (match.result) return `${you ? 'You' : names[ahead]} won ${at}`
    return `${you ? 'You lead' : `${names[ahead]} leads`} ${at} ${best}`
  }

  /**
   * How the game ended for the player, or null as long as they are in it: {head, title, why, players, over}.
   * `players` has {seat, name, life, lost, words} for each of them, and without `over`, the others play on.
   * In a match, they have `wins` too, and `next` says that there is another game after this one.
   */
  get ending() {
    const { match } = this
    const { view, names, seat } = this.state
    const { result, players, turn } = view
    const you = this.watching ? null : seat
    if (!result && !match?.result && (you === null || !players[seat].lost)) return null
    const who = i => (i === you ? 'You' : names[i])
    const why = i => {
      if (!players[i].lost) return ''
      const { reason, turn: then = turn } = this.outs.get(i) ?? {}
      return `${whyOut(reason)} ${then ? `in turn ${then}` : 'before the first turn'}`
    }
    const won = result?.won
    const last = players.map((_, i) => i).filter(i => players[i].lost && this.outs.get(i)?.turn === this.turnNow)
    const reasons = (won === undefined && result ? last : result ? last.filter(i => i !== won) : [seat]).map(i => `${who(i)} ${why(i)}.`)
    if (result && !reasons.length) reasons.push(`It was over in turn ${turn}, because a card said so or it would have gone on for ever.`)
    if (match) {
      const { game, wins, best_of: best, next } = match
      // Whoever gives up a match loses it, whatever the last game was like.
      const first = match.result ? match.result.won : won
      const gaveUp = match.result && wins[first] <= best / 2
      const again = next && `${next.chooser === you ? 'You choose' : `${names[next.chooser]} chooses`} who begins game ${game + 1}.`
      return {
        head: match.result ? 'The match is over' : `Game ${game} is over`,
        title: `${first === undefined ? 'Nobody wins' : first === you ? 'You win' : `${names[first]} wins`} ${match.result ? 'the match' : `game ${game}`}${first === you ? '!' : ''}`,
        why: gaveUp ? `${who(1 - first)} gave up the match.` : [...reasons, `${this.standing}.`, again].filter(Boolean).join(' '),
        players: players.map((p, i) => ({ seat: i, name: names[i], life: p.life, wins: wins[i], lost: first !== undefined && i !== first, words: i === first ? 'won' : gaveUp ? 'gave up' : why(i) })),
        over: true,
        next: Boolean(next),
      }
    }
    return {
      head: result ? 'The game is over' : 'The game goes on',
      title: !result ? 'You are out of the game' : won === undefined ? 'Nobody wins' : won === you ? 'You win!' : `${names[won]} wins`,
      why: [...reasons, ...(result ? [] : ['The others play on.'])].join(' '),
      players: players.map((p, i) => ({ seat: i, name: names[i], life: p.life, lost: p.lost, words: i === won ? 'won' : why(i) })),
      over: Boolean(result),
    }
  }

  nameIn({ battlefield }, id, nobody = 'The face-down creature') {
    return battlefield.find(c => c.id === id)?.now.name || nobody
  }

  /** "Timber Bear and Night Child" */
  creatures(ids) {
    const names = [...new Set(ids.map(id => this.nameIn(this.state.view, id)))]
    return [names.slice(0, -1).join(', '), names.at(-1)].filter(Boolean).join(' and ')
  }

  /**
   * The cards that the player puts into a library in the order they like, from the top down, or null:
   * {cards, away}. `away` says where else they may go, after a scry or a surveil: "bottom" or "graveyard".
   * With `bottom`, the library gets all of them below its other cards.
   */
  get toOrder() {
    if (!this.myTurnToChoose) return null
    const { decision, view } = this.state
    const [kind, info] = kindOf(decision)
    const cards = decision.options.map(o => o.choice.object).filter(id => id !== undefined)
    if (kind === 'order_top') return { cards, away: null, bottom: info.bottom }
    const away = { to_bottom: 'bottom', to_graveyard: 'graveyard' }[kind]
    // After a mulligan, the same question is about cards in the hand.
    const shown = id => view.looking_at.some(c => c.id === id && c.zone === 'library')
    return away && cards.every(shown) ? { cards, away } : null
  }

  /**
   * The engine asks for one card at a time. First for those that go away, the lowest one last,
   * and then for the others, the highest one last. It does not ask about the last one that is left.
   */
  * inOrder(top, away) {
    const [first] = kindOf(this.state.decision)
    const answers = [
      ...away.map(id => [first, id]),
      ...(first !== 'order_top' && top.length ? [[first]] : []),
      ...top.slice(1).reverse().map(id => ['order_top', id]),
    ]
    for (const [kind, id] of answers) {
      const { decision } = this.state
      const option = this.myTurnToChoose && kindOf(decision)[0] === kind
        && decision.options.find(o => (id === undefined ? o.choice === 'done' : o.choice.object === id))
      if (!option) return
      yield option
    }
  }

  /** Answers `toOrder` with the ids of all these cards: what stays on top, from the top down, and what goes away. */
  putBack(top, away = []) {
    return this.answerAll(this.inOrder(top, away))
  }

  /** How many mulligans the player has taken in this game, and what goes to the bottom after them: see `toBottom`. */
  mulligans = 0
  bottom = { question: null, ids: [] }

  /** How many cards go from the hand to the bottom of the library if the player keeps it. Often the first mulligan is free. */
  get mulliganCost() {
    const { decision, view } = this.state
    const { taken = this.mulligans } = kindOf(decision)[1]
    return Math.max(0, taken - ((this.freeMulligan ?? view.players.length > 2) ? 1 : 0))
  }

  /** The player keeps their hand. If that costs cards, they choose them first. */
  keepHand() {
    if (!this.myTurnToChoose || this.busy) return undefined
    if (!this.mulliganCost) return this.choose(find(this.state.decision.options, 'keep'))
    return this.bottomIs([])
  }

  /**
   * The cards that the player chooses for the bottom of their library after a mulligan, or null: {cards, need, chosen, back}.
   * The engine hears of them at `endMulligan`, and never gives one back. Until then, the player can change their
   * mind, and as long as there is a way `back`, they can also take another mulligan.
   */
  get toBottom() {
    if (!this.myTurnToChoose) return null
    const { decision, view, revision } = this.state
    const [kind] = kindOf(decision)
    const now = this.bottom.question === revision
    const back = kind === 'mulligan'
    // A game can also go on in the middle of it.
    if (view.turn || (back ? !now : kind !== 'to_bottom')) return null
    const hand = view.hand.map(c => c.id)
    const cards = back ? hand : decision.options.map(objectOf)
    if (!cards.length || !cards.every(id => hand.includes(id))) return null
    const need = Math.min(cards.length, Math.max(1, this.mulliganCost - hand.length + cards.length))
    return { cards, need, chosen: now ? this.bottom.ids : [], back }
  }

  bottomIs(ids) {
    this.bottom = { question: this.state.revision, ids }
    this.error = null
    this.onChange(this)
  }

  /** Chooses a card for the bottom, or takes it back. If only one goes there, it takes the place of the other one. */
  toggleBottom(id) {
    const { cards, need, chosen } = this.toBottom ?? {}
    if (!cards?.includes(id) || this.busy) return
    if (chosen.includes(id)) this.bottomIs(chosen.filter(c => c !== id))
    else if (need === 1) this.bottomIs([id])
    else if (chosen.length < need) this.bottomIs([...chosen, id])
  }

  /** Back to the question whether to keep the hand. */
  unkeep() {
    if (!this.toBottom?.back || this.busy) return
    this.bottom = { question: null, ids: [] }
    this.error = null
    this.onChange(this)
  }

  /** Keeps the hand without the chosen cards. */
  endMulligan() {
    const { need, chosen } = this.toBottom ?? {}
    return chosen && chosen.length === need ? this.answerAll(this.withoutThese(chosen)) : undefined
  }

  * withoutThese(ids) {
    const keep = find(this.state.decision.options, 'keep')
    if (keep) yield keep
    for (const id of ids) {
      const option = this.myTurnToChoose && kindOf(this.state.decision)[0] === 'to_bottom' && this.state.decision.options.find(o => objectOf(o) === id)
      if (!option) return
      yield option
    }
  }

  /**
   * The combat damage that the player shares out, or null: {from, total, to, need, usual, over}. `to` are the places that
   * can get some (see placeOf), `need` says how much destroys each creature, and `usual` has the shares that most
   * players want, by place. With `over`, some has gone past the creatures already.
   */
  get toShare() {
    if (!this.myTurnToChoose) return null
    const { decision, view } = this.state
    const [kind, { attacker: from, to: next, remaining: total }] = kindOf(decision)
    if (kind !== 'assign_damage') return null
    const numbers = decision.options.map(o => o.choice.number)
    const card = id => view.battlefield.find(c => c.id === id)
    const attack = view.combat.find(a => a.attacker === from)
    // A creature that blocks several attackers shares out its damage among them.
    const fought = attack ? attack.blockers : view.combat.filter(a => a.blockers.includes(from)).map(a => a.attacker)
    const past = Boolean(attack) && placeOf(next) === placeOf(attack.defender)
    const creatures = past ? fought : fought.slice(fought.indexOf(next.object))
    // Some cards change who can be hit. The player gets the plain question then.
    if (!card(from) || !fought.length || (past ? numbers.length !== numbers[0] + 1 : !creatures.includes(next.object) || (total > 1 && !numbers[0] && numbers[1] === total))) return null
    const deadly = card(from).now.keywords.includes('deathtouch')
    const lethal = ({ now, damage }) => Math.min(Math.max(0, now.toughness - damage), deadly ? 1 : Infinity)
    const need = new Map(creatures.map(id => [id, lethal(card(id))]))
    const usual = new Map(past ? [[placeOf(next), numbers[0]]] : [])
    let left = total - (past ? numbers[0] : 0)
    if (past && left !== [...need.values()].reduce((a, b) => a + b, 0)) return null
    for (const [i, id] of creatures.entries()) {
      const n = i === creatures.length - 1 ? left : i || past ? Math.min(left, need.get(id)) : numbers[0]
      usual.set(id, n)
      left -= n
    }
    return { from, total, to: [...usual.keys()], need, usual, over: !past && Math.min(...numbers) > 0 }
  }

  /** The engine asks for one place after the other, and not about the last one. */
  * inShares(from, shares) {
    const open = new Map(shares)
    for (;;) {
      const { decision } = this.state
      const [kind, info] = this.myTurnToChoose ? kindOf(decision) : []
      if (kind !== 'assign_damage' || info.attacker !== from) return
      const place = placeOf(info.to)
      const option = decision.options.find(o => o.choice.number === open.get(place))
      if (!option) return
      open.delete(place)
      yield option
    }
  }

  /** Answers `toShare` with the damage for each place. */
  share(shares) {
    return this.answerAll(this.inShares(this.toShare.from, shares))
  }

  /** The answer to the question on the table that goes on without doing anything, if skipping can start here. */
  get skipOption() {
    if (!this.myTurnToChoose || this.settings.fullControl) return undefined
    const { view, decision, seat } = this.state
    const [kind] = kindOf(decision)
    if (kind === 'priority') return find(decision.options, 'pass')
    // Once somebody attacks, "done" means the attack.
    const attacks = fighters(view, decision.acts_for ?? seat, this.combat).length
    return kind === 'declare_attackers' && !attacks ? find(decision.options, 'done') : undefined
  }

  /** Whoever does something, attacks or blocks wants to see what comes of it. */
  endsSkip(option) {
    const { view, decision } = this.state
    const priority = kindOf(decision)[0] === 'priority'
    const acts = priority ? option.choice !== 'pass' : ['attack', 'block'].includes(choiceOf(option)[0])
    return acts || progress(view, this.skip) === 'there'
  }

  /** Every answer of the player comes by here, before the engine hears of it. Returns whether it ends the skipping. */
  heed(option) {
    if (this.effectAsked) this.decided.add(this.effectAsked)
    const { view, decision } = this.state
    if (kindOf(decision)[0] === 'priority' && option.choice !== 'pass') this.letting = new Set()
    if (option.choice.tap_for_mana && kindOf(decision)[0] === 'priority') this.tappedIn = `${view.turn} ${view.step}`
    if (!this.endsSkip(option)) return false
    this.skip = null
    return true
  }
}

const wait = ms => new Promise(done => setTimeout(done, ms))

/** A guest that takes longer than this for one decision is passed over, in milliseconds. */
const patience = 300_000

export class Table extends AnyTable {
  /**
   * engine: the module from engine/crates/wasm/build.sh, already initialised.
   * setup: {format, seed, seats, first_player}, as in engine/docs/SESSION.md. We look from seat 0.
   * settings: see autoChoice, and `delay`, the pause after each visible event.
   * onChange: called with this table after every change.
   * guests: players from outside the engine, by seat, such as {1: guest}. Their seats
   * need a built-in bot in `setup`, which decides whenever the guest has no answer.
   * `guest.choose(update)` gets the update of its seat, with a decision to make, and
   * resolves to {option, why, problem}: the index of an option or null, and texts for the log.
   * `guest.close()`, if there is one, is called when the player leaves.
   * record: what `game.record()` of another table gave, to go on with that game. It holds the setup too.
   * The same version of the engine takes it, if the cards still lead to the same place. Otherwise this throws an error with `refused`.
   */
  constructor(engine, setup, settings, onChange, guests = {}, record = null) {
    super()
    try {
      this.game = record ? engine.GameSession.fromRecord(record) : new engine.GameSession(JSON.stringify(setup))
    } catch (e) {
      throw Object.assign(e, { refused: Boolean(record) })
    }
    // With the numbers of its format.
    this.setup = JSON.parse(record ?? this.game.record()).setup
    this.bots = this.setup.seats.map(s => Boolean(s.bot))
    this.settings = settings
    this.onChange = onChange
    this.guests = guests
    this.guestSeen = {}
    /** Seat of the guest that everybody is waiting for, or null. */
    this.thinking = null
    this.log = []
    this.seen = 0
    this.error = null
    this.skip = null
    this.running = false
    this.closed = false
    /** Whether the player wants to go on after a game of a match. */
    this.onward = false
    /** What the player has seen coming: things on the stack, by id, and the turn of an attack. */
    this.noticed = { items: new Set(), turn: null }
    this.ask({ type: 'look' })
    // The page shows what happens from now on.
    this.fresh = []
  }

  /** True when a bot decides for the player. */
  get watching() {
    return this.bots[0]
  }

  /** Whether the first mulligan costs no card, or null if that depends on the number of players. */
  get freeMulligan() {
    return this.setup.config.free_mulligan
  }

  /** True when the player has to decide now. */
  get myTurnToChoose() {
    return !this.running && !this.watching && Boolean(this.state.decision)
  }

  /** Sends a request. Returns whether something worth showing happened. */
  ask(request) {
    const answer = JSON.parse(this.game.handle(0, JSON.stringify({ ...request, seen: this.seen })))
    if (answer.type === 'error') {
      this.error = answer.message
      return false
    }
    this.error = null
    const { match } = answer
    if (match && match.game !== this.match?.game) this.newGame(match)
    this.hearShown(answer, this.state)
    this.state = answer
    this.seen = answer.seen
    this.happened = answer.events
    return this.hear(answer.events, answer.seat, answer.names)
  }

  /**
   * What the engine would use to pay for this option, or without one, for what the player is casting, in a promise:
   * {objects, cost, life}, or null. See "What will be tapped" in engine/docs/SESSION.md.
   */
  async payment(option) {
    const request = { type: 'payment', revision: this.state.revision, ...(option && { option: option.index }) }
    return JSON.parse(this.game.handle(0, JSON.stringify(request))).payment ?? null
  }

  /** How the fight ends if nobody does anything else, in a promise, or null. ahead: see `fightAhead`. */
  async foresee(ahead) {
    const answer = JSON.parse(this.game.handle(0, JSON.stringify({ type: 'foresee_fight', revision: this.state.revision, ...ahead })))
    return answer.type === 'fight_foreseen' ? answer : null
  }

  isBot(seat) {
    return this.bots[seat]
  }

  /** After a game: turns up the card that this player would have drawn next. They are the player or a bot. */
  nextCard(seat) {
    this.askAfter('next_card', seat)
  }

  /** After a game: everybody may see the hand of the player or of a bot, and what comes off their library. */
  showHand(seat) {
    this.askAfter('show_hand', seat)
  }

  askAfter(type, seat) {
    this.game.handle(seat, JSON.stringify({ type }))
    this.ask({ type: 'look' })
    this.onChange(this)
  }

  get nextIsMine() {
    // Whoever watches says when they have seen enough of the last game.
    return this.watching ? Boolean(this.between) && !this.onward : super.nextIsMine
  }

  newGame(match) {
    super.newGame(match)
    this.onward = false
    this.noticed = { items: new Set(), turn: null }
  }

  /** Goes on with the next game of the match. deck: {main, sideboard} after sideboarding, as [name, count]. Without it, it stays the same. */
  nextGame(deck = null) {
    if (!this.nextIsMine || this.running) return undefined
    if (!this.watching) this.ask({ type: 'sideboard', ...deck })
    if (this.error) return this.onChange(this)
    this.onward = true
    return this.run()
  }

  /** The player has seen what lies on the stack, and who attacks. */
  notice() {
    const { view, seat } = this.state
    this.noticed.items = new Set(view.stack.map(s => s.id))
    if (attackersOf(view, seat).length) this.noticed.turn = view.turn
  }

  /** What the last event took from the player, if nobody told them that it comes. before: the view at that time. */
  surprise(before) {
    const { seat, names, view } = this.state
    const { words } = losses(this.happened, seat)
    if (!words || view.result || view.players[seat].lost || progress(view, this.skip) === 'before') return null
    const top = before.stack.at(-1)
    const resolved = top && this.happened.some(({ event: e }) => e.type === 'resolved' && e.item === top.id)
    if (resolved) return top.controller === seat || this.noticed.items.has(top.id) ? null : `${names[top.controller]}'s ${top.name}: you lose ${words}.`
    const fights = this.happened.some(({ event: e }) => e.type === 'damage' && e.combat)
    const attackers = fights ? attackersOf(before, seat) : []
    if (attackers.length) return this.noticed.turn === view.turn ? null : `${listed(attackers.map(a => this.nameIn(before, a.attacker)))} attacked you: you lose ${words}.`
    // In their own turn, they do most of it themselves.
    return view.active === seat ? null : `You lose ${words}.`
  }

  /** Waits until the player goes on. */
  async show(hit) {
    this.hit = hit
    const read = new Promise(done => { this.goOn = done })
    this.onChange(this)
    await read
    this.hit = null
    this.notice()
  }

  choose(option) {
    if (!this.myTurnToChoose) return
    this.heed(option)
    this.ask({ type: 'choose', revision: this.state.revision, option: option.index })
    return this.run()
  }

  /** Gives one answer after the other. Each of `options` is looked up when the one before is given. */
  answerAll(options) {
    for (const option of options) {
      this.heed(option)
      this.ask({ type: 'choose', revision: this.state.revision, option: option.index })
      if (this.error) break
    }
    return this.run()
  }

  takeBack() {
    if (!this.myTurnToChoose) return
    this.ask({ type: 'take_back', revision: this.state.revision })
    return this.run()
  }

  /**
   * Passes until this step, or until the next turn, starting with the question on the table.
   * Stops for anything the player can answer, and where they marked a stop.
   */
  skipTo(step) {
    const option = this.skipOption
    const { view, revision } = this.state
    const skip = { turn: view.turn, step }
    if (!option || progress(view, skip) !== 'before') return
    this.skip = skip
    this.ask({ type: 'choose', revision, option: option.index })
    return this.run()
  }

  /** Counts from the next question on: switching it off does not answer the one on the table. */
  setFullControl(on) {
    this.settings.fullControl = on
    if (on) this.skip = null
  }

  concede() {
    this.ask({ type: 'concede' })
    this.goOn()
    return this.run()
  }

  /** Gives up the whole match, also between two games. */
  concedeMatch() {
    this.ask({ type: 'concede_match' })
    this.goOn()
    return this.run()
  }

  close() {
    this.closed = true
    this.goOn()
    for (const guest of Object.values(this.guests)) guest.close?.()
  }

  /** Lets the guest in this seat decide. Returns false if it has no answer. */
  async askGuest(seat) {
    const guest = this.guests[seat]
    if (!guest) return false
    const send = request => JSON.parse(this.game.handle(seat, JSON.stringify(request)))
    const update = send({ type: 'look', seen: this.guestSeen[seat] ?? 0 })
    this.guestSeen[seat] = update.seen
    // Quick answers are not worth a word on the page.
    const slow = setTimeout(() => {
      if (this.closed) return
      this.thinking = seat
      this.onChange(this)
    }, 200)
    let late
    let answer
    try {
      answer = await Promise.race([
        guest.choose(update),
        new Promise((_, fail) => { late = setTimeout(() => fail(new Error('It took too long.')), patience) }),
      ])
    } catch (e) {
      answer = { problem: e.message }
    } finally {
      clearTimeout(slow)
      clearTimeout(late)
      this.thinking = null
    }
    if (this.closed) return true
    const { option, why, problem } = answer ?? {}
    const name = this.state.names[seat]
    if (why && this.settings.reasons) this.log.push(`${name} thinks: ${why}`)
    if (problem) this.log.push(`${name} did not decide, so the ${this.setup.seats[seat].bot} bot does. ${problem}`)
    if (!Number.isInteger(option)) return false
    const reply = send({ type: 'choose', revision: update.revision, option })
    // Meanwhile the game may have gone on, for example because the player gave up.
    return reply.type !== 'error' || ['stale', 'not_your_decision', 'game_over'].includes(reply.code)
  }

  /** Goes on until the player has to decide or the game is over. */
  async run() {
    if (this.running) return this.onChange(this)
    this.running = true
    try {
      while (!this.closed) {
        const seat = this.game.waitingFor()
        if (seat === undefined) break
        // After a game of a match, the player looks at its end and at their deck for as long as they like.
        if (this.between && !this.onward) break
        let visible
        const { view: before } = this.state
        if (this.bots[seat]) {
          // Guests answer the questions of a game, and keep their decks between two of them.
          if (this.between || !await this.askGuest(seat)) this.game.runBots(1)
          if (this.closed) break
          visible = this.ask({ type: 'look' })
        } else {
          const option = this.lettingOption ?? this.quietOption ?? autoChoice(this.state, this.settings, this.skip, this.tapped)
          if (!option) {
            this.notice()
            break
          }
          visible = this.ask({ type: 'choose', revision: this.state.revision, option: option.index })
          if (this.error) break
        }
        const hit = this.settings.hits && !this.watching && this.surprise(before)
        if (hit) await this.show(hit)
        else if (visible && this.settings.delay) {
          this.onChange(this)
          await wait(this.settings.delay)
        }
      }
    } finally {
      this.running = false
    }
    if (!this.closed) this.onChange(this)
  }
}
