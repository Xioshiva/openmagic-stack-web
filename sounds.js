// A few short sounds, made on the spot: no files. Nothing here knows about the table.

/** How each of them sounds: [kind, pitch at the start, pitch at the end, start, length, loudness], in Hz and seconds. */
const notes = {
  card: [['noise', 2600, 900, 0, .07, .5]],
  spell: [['triangle', 420, 640, 0, .16, .5], ['triangle', 640, 960, .07, .2, .3]],
  attack: [['noise', 900, 250, 0, .16, .8], ['triangle', 190, 110, 0, .18, .8]],
  hit: [['sine', 170, 55, 0, .32, 1], ['noise', 500, 120, 0, .14, .8]],
  turn: [['sine', 523, 523, 0, .22, .6], ['sine', 784, 784, .13, .38, .6]],
  won: [['triangle', 523, 523, 0, .2, .6], ['triangle', 659, 659, .15, .2, .6], ['triangle', 784, 784, .3, .5, .6]],
  lost: [['triangle', 392, 392, 0, .25, .6], ['triangle', 311, 311, .2, .25, .6], ['triangle', 233, 220, .4, .6, .6]],
}

/** The one sound that says most about these events, for the player in this seat, or null. */
export function soundOf(events, seat) {
  const is = (type, test = () => true) => events.some(({ event: e }) => e.type === type && test(e))
  if (is('game_over')) return is('game_over', e => e.result?.won === seat) ? 'won' : 'lost'
  if (is('player_lost', e => e.player === seat)) return 'lost'
  if (is('life_lost', e => e.player === seat)) return 'hit'
  if (is('turn_began', e => e.player === seat)) return 'turn'
  if (is('attacked')) return 'attack'
  if (is('spell_cast') || is('ability_activated')) return 'spell'
  return is('land_played') ? 'card' : null
}

let context
let hiss

/** Plays one of them, if the browser allows it. It does so after the first click on the page. */
export function play(name) {
  const Context = globalThis.AudioContext
  if (!Context) return
  context ??= new Context()
  if (context.state !== 'running') {
    // Too late for this one, but the next one comes in time.
    context.resume().catch(() => {})
    return
  }
  for (const [kind, from, to, start, length, loud] of notes[name]) {
    const begin = context.currentTime + start
    const end = begin + length
    const volume = context.createGain()
    volume.gain.setValueAtTime(0, begin)
    volume.gain.linearRampToValueAtTime(loud * .16, begin + .008)
    volume.gain.exponentialRampToValueAtTime(.0005, end)
    volume.connect(context.destination)
    let source
    let pitch
    if (kind === 'noise') {
      const filter = context.createBiquadFilter()
      filter.type = 'bandpass'
      filter.connect(volume)
      source = context.createBufferSource()
      source.buffer = hiss ??= noise(context)
      source.connect(filter)
      pitch = filter.frequency
    } else {
      source = context.createOscillator()
      source.type = kind
      source.connect(volume)
      pitch = source.frequency
    }
    pitch.setValueAtTime(from, begin)
    pitch.exponentialRampToValueAtTime(to, end)
    source.start(begin)
    source.stop(end)
  }
}

function noise({ sampleRate }) {
  const buffer = new AudioBuffer({ length: sampleRate / 2, sampleRate })
  const data = buffer.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  return buffer
}
