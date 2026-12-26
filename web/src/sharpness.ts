// Slow graphics get fewer pixels rather than fewer frames, and get them back when there is room again. Pure logic.

const LEVELS = [.6, .7, .85, 1]       // share of the full width and height
const SETTLE = 5000                   // ms after boarding or a jump: loading is slow on every computer
const SPAN = 1500                     // ms that are judged together
const TOO_SLOW = 27, ROOM = 22        // mean ms per frame: fewer pixels above the first, a try with more below the second
const PATIENCE = 8000, LONGEST = 240000

export class Sharpness {
  private level = LEVELS.length - 1
  private wait = SETTLE               // until frames count again
  private sum = 0
  private count = 0
  private slow = 0                    // slow spans in a row
  private since = 0                   // ms at this level
  private pause = PATIENCE            // before the next try with more pixels; doubles after each one that failed
  private tried = false               // this level is a try

  get value() { return LEVELS[this.level] }

  /** The next frames say nothing about the ride itself. */
  settle() { this.wait = SETTLE; this.sum = this.count = this.slow = 0 }

  /** Call for every frame with its length in ms; true if the value has changed. */
  frame(ms: number): boolean {
    if (this.wait > 0) { this.wait -= ms; return false }
    this.sum += ms
    this.count++
    if (this.sum < SPAN) return false
    const mean = this.sum / this.count
    this.since += this.sum
    this.sum = this.count = 0
    this.slow = mean > TOO_SLOW ? this.slow + 1 : 0
    if (this.slow >= 2 && this.level > 0) {          // twice in a row: one hiccup is no reason
      this.pause = this.tried ? Math.min(LONGEST, this.pause * 2) : PATIENCE
      this.tried = false
      return this.change(-1)
    }
    if (this.tried && this.since > 20000) { this.tried = false; this.pause = PATIENCE }      // it works
    if (mean < ROOM && this.level < LEVELS.length - 1 && this.since > this.pause) {
      this.tried = true
      return this.change(1)
    }
    return false
  }

  private change(by: number) {
    this.level += by
    this.since = this.slow = 0
    this.wait = 300                   // the first frames after a change are slow by themselves
    return true
  }
}
