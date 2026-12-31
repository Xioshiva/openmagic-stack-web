// Players that are not part of the engine, for the "Bot" menu of the start screen.
// Each is a block you can take out: remove its line, or this whole file.
// A player is {name, join}. `await join({seat, deck})` makes a guest for one game, see
// the class Table in game.js, or throws an Error that tells the user what is missing.
import * as agent from '../addons/agent/web.js'

export const players = { ...agent.players }
