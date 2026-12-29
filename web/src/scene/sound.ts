// Makes the sounds of the vehicles with Web Audio, from noise and simple tones. Only the announcements are files, made by tools/make_voice.py.
import { fading, type Cue, type Levels } from '../model/sounds.ts'

/** A vehicle as the listener hears it. */
export interface Heard { id: string; bus: boolean; levels: Levels; distance: number; pan: number }      // pan: -1 left, 1 right
type Place = 'inside' | 'outside'

const LOUD = .75                        // of everything
const SOFT = .09                        // s in which levels follow
const DUCKED = .5                       // of it while somebody speaks
const PASSING = 3                       // other vehicles heard at once

function noise(ctx: BaseAudioContext): AudioBuffer {
  const b = ctx.createBuffer(1, ctx.sampleRate * 5, ctx.sampleRate), d = b.getChannelData(0)
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
  return b
}

/** The sounds of one vehicle that never stop, only become quiet. */
class Voice {
  id = ''
  readonly input: GainNode              // also takes the single sounds
  private bus?: boolean
  private roll: GainNode; private rollTone: BiquadFilterNode
  private motor: GainNode; private motorTone: BiquadFilterNode; private tones: OscillatorNode[]
  private squeal: GainNode; private whistles: BiquadFilterNode[]
  private wall: BiquadFilterNode; private level: GainNode; private side: StereoPannerNode

  constructor(private ctx: BaseAudioContext, hiss: AudioBuffer, out: AudioNode) {
    const gain = (v = 0) => { const g = ctx.createGain(); g.gain.value = v; return g }
    const filter = (type: BiquadFilterType, f: number, q = .7) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b }
    const source = ctx.createBufferSource()
    source.buffer = hiss
    source.loop = true
    source.start(0, Math.random() * 4)
    this.input = gain(1)
    this.wall = filter('lowpass', 2000)
    this.level = gain()
    this.side = ctx.createStereoPanner()
    this.input.connect(this.wall).connect(this.level).connect(this.side).connect(out)
    this.rollTone = filter('lowpass', 200)
    this.roll = gain()
    source.connect(this.rollTone).connect(this.roll).connect(this.input)
    this.motorTone = filter('lowpass', 400)
    this.motor = gain()
    this.tones = [0, 1, 2].map(() => { const o = ctx.createOscillator(); o.connect(this.motorTone); o.start(); return o })
    this.motorTone.connect(this.motor).connect(this.input)
    this.squeal = gain()
    this.whistles = [1480, 2310, 3170].map(f => { const b = filter('bandpass', f, 55); source.connect(b).connect(this.squeal); return b })
    this.squeal.connect(this.input)
  }
  set(h: Heard, inside: boolean, own: boolean) {
    const now = this.ctx.currentTime, to = (p: AudioParam, v: number, soft = SOFT) => p.setTargetAtTime(v, now, soft)
    const { rolling, motor, pitch, squeal } = h.levels, fresh = this.id !== h.id
    if (this.bus !== h.bus) this.tones.forEach((o, i) => { o.type = h.bus ? (['sawtooth', 'square', 'triangle'] as const)[i] : (['sawtooth', 'triangle', 'triangle'] as const)[i] })
    this.bus = h.bus
    this.id = h.id
    const parts = h.bus ? [1, .5, 2.01] : [1, 2.01, 3.98]
    this.tones.forEach((o, i) => fresh ? o.frequency.setValueAtTime(pitch * parts[i], now) : to(o.frequency, pitch * parts[i]))
    to(this.motorTone.frequency, h.bus ? 260 + 450 * motor : Math.max(250, pitch * 1.6))
    to(this.motor.gain, motor * (h.bus ? .17 : .16))
    to(this.rollTone.frequency, h.bus ? 180 + 700 * rolling : 140 + 520 * rolling)
    to(this.roll.gain, rolling * (h.bus ? .7 : 1.6))
    to(this.squeal.gain, squeal * squeal * 1.3)
    this.whistles.forEach((w, i) => to(w.frequency, [1480, 2310, 3170][i] * (1 + .05 * Math.sin(now * (1.3 + i)) - .06 * (1 - squeal)), .3))
    to(this.wall.frequency, inside ? own ? 1500 : 700 : 9000 * fading(h.distance / 4) + 900)
    to(this.level.gain, inside ? own ? .8 : .55 * fading(h.distance) : fading(h.distance))
    to(this.side.pan, inside && own ? 0 : h.pan)
  }
  quiet() { this.id = ''; this.level.gain.setTargetAtTime(0, this.ctx.currentTime, SOFT) }
}

export class Sound {
  private out: GainNode
  private hiss: AudioBuffer
  private own: Voice
  private others: Voice[]
  private blink = false
  private idle = 0                      // when it became silent
  private going = false
  private speaker: BiquadFilterNode     // small loudspeakers in the ceiling have no bass
  private speech?: { nodes: AudioBufferSourceNode[] }

  constructor(readonly ctx: BaseAudioContext) {
    const press = ctx.createDynamicsCompressor()         // keeps a passing tram from being too loud
    press.threshold.value = -16
    press.ratio.value = 5
    this.out = ctx.createGain()
    this.out.gain.value = 0
    this.out.connect(press).connect(ctx.destination)
    this.speaker = ctx.createBiquadFilter()
    this.speaker.type = 'highpass'
    this.speaker.frequency.value = 260
    this.speaker.connect(ctx.destination)
    this.hiss = noise(ctx)
    this.own = new Voice(ctx, this.hiss, this.out)
    this.others = Array.from({ length: PASSING }, () => new Voice(ctx, this.hiss, this.out))
  }

  /** Nothing is heard unless this is called with `true`; the computer rests meanwhile. */
  play(on: boolean) {
    const now = performance.now(), { ctx } = this
    if (on !== this.going) {
      this.going = on
      this.idle = now
      this.out.gain.setTargetAtTime(on ? LOUD : 0, ctx.currentTime, on ? .15 : .05)
    }
    if (!(ctx instanceof AudioContext)) return
    if (on && ctx.state !== 'running') ctx.resume().catch(() => {})
    if (!on && ctx.state === 'running' && now - this.idle > 600) ctx.suspend()
  }

  /** own: the vehicle of the ride; place: where the listener is; ticking: whether a lamp of the indicators is lit. */
  update(own: Heard, others: Heard[], place: Place, ticking: boolean) {
    const inside = place === 'inside'
    this.own.set(own, inside, true)
    const near = [...others].sort((a, b) => a.distance - b.distance).slice(0, PASSING)
    for (const v of this.others) if (!near.some(h => h.id === v.id)) v.quiet()
    for (const h of near) (this.others.find(v => v.id === h.id) ?? this.others.find(v => !v.id))?.set(h, inside, false)
    if (inside && ticking !== this.blink) this.tick(ticking)
    this.blink = ticking
  }

  /** Says recorded sentences one after the other; the vehicle becomes a little quieter meanwhile. A missing file is left out. */
  async say(files: string[]) {
    this.hush()
    const mine = this.speech = { nodes: [] as AudioBufferSourceNode[] }, { ctx } = this
    const load = async (f: string) => { try { const r = await fetch(f); return r.ok ? await ctx.decodeAudioData(await r.arrayBuffer()) : null } catch { return null } }
    const buffers = (await Promise.all(files.map(load))).filter(b => !!b)
    if (this.speech !== mine || !buffers.length) return              // the passenger has got off meanwhile, or paused
    let at = ctx.currentTime + .1
    this.out.gain.setTargetAtTime(LOUD * DUCKED, at, .1)
    for (const b of buffers) {
      const n = ctx.createBufferSource()
      n.buffer = b
      n.connect(this.speaker)
      n.start(at)
      at += b.duration + .35
      mine.nodes.push(n)
    }
    mine.nodes.at(-1)!.onended = () => { if (this.speech === mine) this.hush() }
  }
  hush() {
    if (!this.speech) return
    for (const n of this.speech.nodes) { n.onended = null; n.stop(); n.disconnect() }
    this.speech = undefined
    if (this.going) this.out.gain.setTargetAtTime(LOUD, this.ctx.currentTime, .3)
  }

  cue(cue: Cue, bus: boolean) {
    const t = this.ctx.currentTime + .02
    if (cue === 'bell') for (const at of [0, .24]) [[1, .13, 1.1], [2.02, .07, .7], [2.74, .06, .45], [5.4, .025, .2]].forEach(([k, g, d]) => this.tone(1180 * k, t + at, d, g))
    else if (cue === 'chime') for (let i = 0; i < 3; i++) this.tone(bus ? 1050 : 1320, t + i * .42, .2, .07, true)
    else if (cue === 'hiss') this.puff(t, .75, 'highpass', 2600, .16)
    else {
      this.puff(t, .5, 'bandpass', cue === 'open' ? 1500 : 1100, .22)
      this.tone(75, t + (cue === 'open' ? .42 : .62), .16, .5)
      this.puff(t + (cue === 'open' ? .42 : .62), .07, 'lowpass', 900, .5)
    }
  }
  private tick(on: boolean) { this.puff(this.ctx.currentTime + .005, .025, 'bandpass', on ? 2300 : 1700, .35) }

  /** A tone that dies away, or one that is held. */
  private tone(f: number, at: number, length: number, loud: number, held = false) {
    const o = this.ctx.createOscillator(), g = this.ctx.createGain()
    o.frequency.value = f
    g.gain.setValueAtTime(0, at)
    g.gain.linearRampToValueAtTime(loud, at + .006)
    if (held) { g.gain.setValueAtTime(loud, at + length - .02); g.gain.linearRampToValueAtTime(0, at + length) }
    else g.gain.exponentialRampToValueAtTime(1e-4, at + length)
    o.connect(g).connect(this.own.input)
    o.start(at)
    o.stop(at + length + .02)
    o.onended = () => g.disconnect()
  }
  private puff(at: number, length: number, type: BiquadFilterType, f: number, loud: number) {
    const n = this.ctx.createBufferSource(), b = this.ctx.createBiquadFilter(), g = this.ctx.createGain()
    n.buffer = this.hiss
    b.type = type
    b.frequency.value = f
    g.gain.setValueAtTime(0, at)
    g.gain.linearRampToValueAtTime(loud, at + Math.min(.03, length / 5))
    g.gain.exponentialRampToValueAtTime(1e-4, at + length)
    n.connect(b).connect(g).connect(this.own.input)
    n.start(at, Math.random() * 3, length + .02)
    n.onended = () => g.disconnect()
  }
}
