// What stands below the start screens: whose work this is, and where to find it.
import { h } from './view.js'

const UNOFFICIAL = 'An unofficial fan project, not made, approved or endorsed by Wizards of the Coast.'

const link = (href, text) => h('a', { href, target: '_blank', rel: 'noreferrer' }, text)

/** Where the advice of a bot comes from, in the words of the set (`credit`), with its addresses and its licence as links. Or null. */
export const adviceCredit = words => words
  ? h('p.credited.small', {}, 'The hints: ', words.split(/(https:\/\/[^\s),]+|CC BY 4\.0)/).map((part, i) => i % 2 ? link(part.startsWith('https') ? part : 'https://creativecommons.org/licenses/by/4.0/', part) : part))
  : null

/** pack: the cards to choose from, if there is a choice. */
export const credits = pack => h('footer.credits.small', {},
  h('p', {}, pack?.credit ?? UNOFFICIAL),
  h('p', {}, 'It is free and open source: ', link('https://github.com/Xioshiva/openmagic-stack', 'the rules engine'),
    ' for your own games and bots, and ', link('https://github.com/Xioshiva/openmagic-stack-web', 'this page'),
    '. There are no accounts. Games against bots and your options stay in this browser.'))
