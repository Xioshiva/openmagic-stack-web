// How loud somebody speaks, as a number from 0 to 1. The sound itself never leaves this file.

/** Loudness in decibels where speaking begins, and where it is as loud as it gets. */
const QUIET = -48
const LOUD = -14
/** How often there is a new number, and how long a pause in speaking may be, in milliseconds. */
const EVERY = 125
const HOLD = 300

/** How loud these samples are, from 0 for silence to 1. Samples go from -1 to 1. */
export function loudness(samples) {
  if (!samples.length) return 0
  let sum = 0
  for (const s of samples) sum += s * s
  const decibels = 10 * Math.log10(sum / samples.length)
  // Silence is minus infinity.
  return decibels > QUIET ? Math.min(1, (decibels - QUIET) / (LOUD - QUIET)) : 0
}

/** Turns samples into what is worth telling others. */
export class Speech {
  constructor() {
    this.peak = 0
    this.heard = -Infinity
    this.told = -Infinity
    this.speaks = false
  }

  /**
   * Takes the newest samples, and the time in milliseconds. Returns a level to tell, or null if
   * there is nothing new: about eight numbers a second while somebody speaks, and a single 0 at the end.
   */
  add(samples, now) {
    const level = loudness(samples)
    if (level > 0) this.heard = now
    this.peak = Math.max(this.peak, level)
    if (now - this.heard > HOLD) {
      const ends = this.speaks
      this.speaks = false
      this.peak = 0
      return ends ? 0 : null
    }
    if (now - this.told < EVERY) return null
    const told = Math.max(0.01, Math.round(this.peak * 100) / 100)
    this.told = now
    this.peak = 0
    this.speaks = true
    return told
  }
}

/** Why this page cannot use a microphone, or null if it can. */
export function whyNot() {
  if (globalThis.navigator?.mediaDevices?.getUserMedia && globalThis.AudioWorkletNode) return null
  return globalThis.isSecureContext === false
    ? 'Browsers only allow the microphone on pages with https, on this computer itself (localhost), and in files that you open. This page came over http.'
    : 'This browser does not give pages a microphone.'
}

// Runs next to the sound, so it also works while the page is in the background. Collects
// 2048 samples, about 45 milliseconds, and hands them to the page.
const collector = `registerProcessor('collector', class extends AudioWorkletProcessor {
  constructor() { super(); this.all = new Float32Array(2048); this.at = 0 }
  process([[samples]]) {
    if (!samples) return true
    this.all.set(samples, this.at)
    this.at += samples.length
    if (this.at >= this.all.length) { this.port.postMessage(this.all); this.at = 0 }
    return true
  }
})`

/**
 * Listens to the microphone until the returned function is called. Asks the player first, as
 * browsers do. `onLevel` gets a level from 0 to 1, see Speech. `onEnd` is called if the microphone goes away.
 */
export async function listen(onLevel, onEnd) {
  const problem = whyNot()
  if (problem) throw new Error(problem)
  let stream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
  } catch (e) {
    throw new Error(e.name === 'NotAllowedError' ? 'The browser did not allow the microphone.' : 'There is no microphone that works.')
  }
  const context = new AudioContext()
  const stop = () => {
    for (const track of stream.getTracks()) track.stop()
    context.close().catch(() => {})
  }
  try {
    const url = URL.createObjectURL(new Blob([collector], { type: 'text/javascript' }))
    await context.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url))
    await context.resume()
    const node = new AudioWorkletNode(context, 'collector')
    const speech = new Speech()
    node.port.onmessage = ({ data }) => {
      const level = speech.add(data, performance.now())
      if (level !== null) onLevel(level)
    }
    // The collector puts out silence. Some browsers only run what leads to the speakers.
    context.createMediaStreamSource(stream).connect(node).connect(context.destination)
    stream.getTracks()[0].addEventListener('ended', () => { stop(); onEnd() })
  } catch {
    stop()
    throw new Error('The browser could not listen to the microphone.')
  }
  return stop
}
