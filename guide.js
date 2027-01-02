// Explains a first game, one thing at a time, when it comes up. Nothing here knows about the page.
import { choiceOf, kindOf } from './game.js'
import { attackersOf, listed } from './news.js'

/** What a lesson can know about the moment. */
function momentOf(table) {
  const { view, decision, seat, names } = table.state
  const asked = table.myTurnToChoose && !table.hit
  const options = asked ? decision.options : []
  const can = choice => options.filter(o => choiceOf(o)[0] === choice).map(o => choiceOf(o)[1])
  const hand = ids => view.hand.filter(c => ids.includes(c.id))
  const usable = hand(can('cast'))
  const attackers = attackersOf(view, seat)
  const top = view.stack.at(-1)
  return {
    table, view, seat, options, usable, attackers,
    kind: asked ? kindOf(decision)[0] : null,
    mine: view.active === seat,
    lands: hand(can('play_land')),
    creatures: usable.filter(c => c.now.types.includes('creature')),
    /** What somebody else has put on the stack. */
    theirs: top && top.controller !== seat ? top : null,
    others: listed(names.filter((_, i) => i !== seat)),
    /** What the player can send into a fight, to click on. */
    fighters: [...new Set(options.map(o => o.choice.attack?.attacker ?? o.choice.block?.blocker).filter(id => id !== undefined))].map(id => ({ id })),
    isNew: view.battlefield.some(c => c.now.controller === seat && c.sick && c.now.types.includes('creature')),
  }
}

const places = cards => cards.map(c => `[data-id="${c.id}"]`)
const namesOf = cards => listed([...new Set(cards.map(c => c.now.name))])
const button = ['.prompt .main']

/**
 * The first one that fits the moment counts.
 * when: whether it fits. title, text and `again`, the text from the second time on, can
 * depend on the moment. at: selectors of what to look at on the page.
 */
const lessons = [
  {
    id: 'gave-up', when: m => m.view.result && m.table.outs.get(m.seat)?.reason === 'conceded', title: 'You gave up this game',
    text: m => `With “Play again” you get new cards from the same deck, and ${m.others} too. What you have read already comes shorter then.`,
  },
  {
    id: 'over', when: m => m.view.result, title: 'That was a whole game',
    text: 'You know the basics now. With “Play again” you get new cards from the same deck. On the start screen there are other decks.',
  },
  {
    id: 'hit', when: m => m.table.hit, title: 'That cost you life', at: () => ['.mine .avatar'],
    text: 'Your life stands next to your name. Everybody begins with 20, and whoever has none left has lost.',
  },
  {
    id: 'bottom', when: m => m.table.toBottom, title: 'What a new hand costs', at: () => ['.mine .hand'],
    text: 'You always draw seven cards, but for every new hand, one of them goes to the bottom of your library. Choose what you need the least. Nothing is final before “End mulligan”.',
  },
  {
    id: 'hand', when: m => m.kind === 'mulligan', title: 'Your first cards', at: () => ['.mine .hand'],
    text: ({ view, others }) => {
      const lands = view.hand.filter(c => c.now.types.includes('land'))
      const good = lands.length > 1 && lands.length < 5
      return `You play against ${others}, a simple bot. Point at one of the seven cards in your hand to see it in large. ${namesOf(lands) || 'Forest'} is a land: lands pay for all other cards. `
        + `You have ${lands.length}, ${good ? 'which is a good start, so keep this hand.' : 'and two to four would be better, so you may take a new hand with “Mulligan”.'}`
    },
  },
  {
    id: 'answer', when: m => m.kind === 'priority' && m.theirs && m.usable.length, title: 'You can answer', at: m => places(m.usable),
    text: m => `${m.others} uses ${m.theirs.name}, but it has not happened yet. First you may answer with ${namesOf(m.usable)}, which then happens before it. Or you let it happen.`,
  },
  {
    id: 'coming', when: m => m.kind === 'priority' && m.theirs, title: 'Look what comes', at: () => button,
    text: m => `${m.others} uses ${m.theirs.name}. You have nothing to answer it with at the moment, so read what it does and go on.`,
  },
  {
    id: 'target', when: m => m.kind === 'choose_target', title: 'Choose a target',
    text: 'This works on one creature or player. Click the one you mean: everything that you can choose has a bright edge.',
    again: 'Click a creature or a player with a bright edge.',
  },
  {
    id: 'attack', when: m => m.kind === 'declare_attackers', title: 'Attack', at: m => places(m.fighters),
    text: m => `Click every creature that should attack ${m.others}, then the button. ${m.others} can put creatures in the way. Each attacker that nobody blocks takes as much life as the first of its two numbers says. `
      + 'A creature turns sideways when it attacks, and then it can\'t block until your next turn.',
    again: 'Attack with creatures that are stronger than those on the other side, or that nobody there can block.',
  },
  {
    id: 'helpless', when: m => m.kind === 'declare_blockers' && m.attackers.length && !m.fighters.length, title: 'Nobody can block', at: () => button,
    text: m => `You are attacked, and none of your creatures can get in the way: those that lie sideways can't, and some attackers can only be blocked by special ones. You lose ${hurt(m)} life.`,
    again: m => `None of your creatures can block now. You lose ${hurt(m)} life.`,
  },
  {
    id: 'block', when: m => m.kind === 'declare_blockers' && m.attackers.length, title: 'Somebody attacks you', at: m => places(m.fighters),
    text: m => `Click one of your creatures to put it in the way. Then the two creatures fight each other, and you lose no life. Without a block you lose ${hurt(m)} life.`,
    again: m => `Block if your creature wins or survives the fight. Without a block you lose ${hurt(m)} life.`,
  },
  {
    id: 'trick', when: m => m.kind === 'priority' && m.view.step === 'declare_blockers' && m.usable.length, title: 'A surprise in the fight', at: m => places(m.usable),
    text: m => `Now it is clear who fights whom, and no damage has been dealt yet. That is the best moment for ${namesOf(m.usable)}: click it, and then one of your creatures that fight.`,
    again: m => `You can use ${namesOf(m.usable)} before the damage is dealt, or go on without it.`,
  },
  {
    id: 'wait', when: m => m.kind === 'priority' && !m.mine && m.usable.length, title: 'You could act now', at: () => button,
    text: m => `It is ${m.others}'s turn. The game stops here because you could use ${namesOf(m.usable)}. In a fight, it is worth the most once it is clear who blocks whom, so go on for now.`,
    again: m => `You can keep ${namesOf(m.usable)} for a fight, and go on.`,
  },
  {
    id: 'land', when: m => m.lands.length, title: 'Play a land', at: m => places(m.lands),
    text: m => `Click ${namesOf(m.lands)} in your hand. You may play one land in each of your turns. It stays on the table and gives you one mana per turn, and mana pays for your cards.`,
    again: 'Play your land for this turn first.',
  },
  {
    id: 'creature', when: m => m.creatures.length, title: 'Cast a creature', at: m => places(m.creatures),
    text: 'You can pay for the cards with a bright edge, so click one. Its price stands at the top right, and your lands pay it for you. The two numbers at the bottom right are its power, '
      + 'the damage that it deals, and its toughness, the damage that destroys it.',
    again: 'You have the mana for another creature.',
  },
  {
    id: 'later', when: m => m.kind === 'priority' && m.mine && m.usable.length, title: 'Keep it for later', at: () => button,
    text: m => `You could pay for ${namesOf(m.usable)}, but it is an instant: you can use it at any time, also in the middle of a fight or in somebody else's turn. It is worth more there, so go on without it.`,
    again: m => `Keep ${namesOf(m.usable)} for a fight, and go on.`,
  },
  {
    id: 'new', when: m => m.kind === 'priority' && m.mine && m.isNew, title: 'Your creature is new', at: () => button,
    text: m => `It can't attack in the turn in which it comes, but it can block from now on. There is nothing more to do, so end your turn. Then it is ${m.others}'s turn.`,
    again: 'Nothing more to do. New creatures can attack in your next turn.',
  },
  {
    id: 'end', when: m => m.kind === 'priority' && m.mine, title: 'End your turn', at: () => button,
    text: m => `There is nothing more that you can pay for, so end your turn. ${m.others} does the same as you: a land, creatures, an attack. When it is your turn again, you draw a card and can use your lands again.`,
    again: 'Nothing more to do in this turn.',
  },
  {
    id: 'share', when: m => m.kind === 'assign_damage', title: 'Share out the damage',
    text: 'This creature can hurt more than one. The game proposes what most players would do: each creature in its way gets as much as destroys it, which is its second number. '
      + 'With trample, the rest hits the player. If you like it, deal the damage.',
  },
  {
    id: 'seven', when: m => m.kind && m.view.step === 'cleanup', title: 'Too many cards',
    text: 'You may keep seven cards at the end of your turn. Choose what you need the least.',
  },
  {
    id: 'theirs', when: m => !m.kind && !m.mine && m.view.turn, title: m => `${m.others}'s turn`,
    text: m => `The list of events says what ${m.others} does. The game asks you when you can do something about it.`,
  },
  {
    id: 'other', when: m => m.kind, title: 'Your decision',
    text: 'Everything that you can choose has a bright edge or a button.',
  },
]

/** The life that the player loses if nobody blocks. */
const hurt = m => m.attackers.reduce((sum, a) => sum + Math.max(0, m.view.battlefield.find(c => c.id === a.attacker)?.now.power ?? 0), 0)

export class Guide {
  /** seen: the ids of the lessons that the player had already, which grows. */
  constructor(seen = []) {
    this.seen = new Set(seen)
    this.now = null
  }

  /** What to tell the player at this moment: {title, text, at, first}. Stays until there is something else to say. */
  lesson(table) {
    const moment = momentOf(table)
    const lesson = lessons.find(l => l.when(moment))
    if (!lesson) return this.now
    const { id, title, text, again, at } = lesson
    // While the page is drawn anew for the same question, the first explanation stays.
    const question = `${id} ${moment.view.turn}`
    const first = this.now?.question === question ? this.now.first : !this.seen.has(id)
    this.seen.add(id)
    const say = words => (typeof words === 'function' ? words(moment) : words)
    this.now = { question, title: say(title), text: say(first ? text : again ?? text), at: first ? at?.(moment) ?? [] : [], first }
    return this.now
  }
}

/** The first seed from `from` on with which seat 0 begins, with `lands` lands and something to cast in the second turn. */
export function goodStart(engine, setup, from = Math.floor(Math.random() * 65536), lands = 3) {
  for (let seed = from; seed < from + 500; seed++) {
    const game = new engine.GameSession(JSON.stringify({ ...setup, seed: String(seed) }))
    const { view } = JSON.parse(game.handle(0, '{"type":"look","seen":0}'))
    game.free()
    const early = view.hand.some(c => c.now.types.includes('creature') && c.now.mana_value <= 2)
    if (view.active === 0 && early && view.hand.filter(c => c.now.types.includes('land')).length === lands) return String(seed)
  }
  return String(from)
}
