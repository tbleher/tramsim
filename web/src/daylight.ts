// Where the sun stands over Munich, and what that means for the light. Pure maths, no rendering.

const LAT = 48.14, LON = 11.57, RAD = Math.PI / 180

/** Height of the sun and its direction clockwise from north, in degrees. date: any time on that day, read in UTC;
 *  clock: seconds after midnight on a Munich clock, may exceed 24 h. */
export function sunAt(date: Date, clock: number): { elevation: number; azimuth: number } {
  const midnight = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
  const noon = new Date(midnight + 12 * 36e5)
  const offset = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: 'numeric', hourCycle: 'h23' }).format(noon)) - 12
  const d = (midnight + (clock - offset * 3600) * 1000 - Date.UTC(2000, 0, 1, 12)) / 864e5          // days since J2000
  const g = (357.529 + .98560028 * d) * RAD, q = 280.459 + .98564736 * d
  const l = (q + 1.915 * Math.sin(g) + .02 * Math.sin(2 * g)) * RAD, e = (23.439 - 3.6e-7 * d) * RAD
  const declination = Math.asin(Math.sin(e) * Math.sin(l)), ascension = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l))
  const h = (280.46062 + 360.98564737 * d + LON) * RAD - ascension, lat = LAT * RAD
  const elevation = Math.asin(Math.sin(lat) * Math.sin(declination) + Math.cos(lat) * Math.cos(declination) * Math.cos(h))
  const azimuth = Math.atan2(-Math.sin(h), Math.tan(declination) * Math.cos(lat) - Math.sin(lat) * Math.cos(h))
  return { elevation: elevation / RAD, azimuth: (azimuth / RAD + 360) % 360 }
}

type Rgb = [number, number, number]
export interface Light {
  low: Rgb; high: Rgb                 // sky at the horizon (also the haze) and overhead, sRGB 0..255
  sky: Rgb; ground: Rgb; ambient: number
  sun: Rgb; strength: number
  glow: number                        // reddish light around the sun
}
const hex = (s: string) => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16)) as Rgb
const step = (low: string, high: string, sky: string, ground: string, ambient: number, sun: string, strength: number, glow: number): Light =>
  ({ low: hex(low), high: hex(high), sky: hex(sky), ground: hex(ground), ambient, sun: hex(sun), strength, glow })
const STEPS: [elevation: number, light: Light][] = [
  [-12, step('#1c2536', '#070b17', '#7f93c4', '#4c4a58', .5, '#ff8a4a', 0, 0)],
  [-6, step('#46506e', '#15233f', '#8a9cc8', '#5a5561', .8, '#ff8a4a', 0, .35)],
  [-2, step('#a98d8c', '#3a557f', '#b9b9cc', '#85776f', 1.4, '#ff8a4a', 0, .8)],
  [0, step('#c9a893', '#4f73a0', '#cfc6c8', '#978475', 1.75, '#ff9450', 0, 1)],
  [3, step('#d8c0aa', '#6189b6', '#e2d6ca', '#a8937f', 2.05, '#ffa964', 1.5, .8)],
  [10, step('#d9d5ce', '#6b99c6', '#eeeae2', '#b5a390', 2.3, '#ffd3a0', 2.3, .3)],
  [25, step('#d3dfe6', '#6fa3cf', '#f1f1ef', '#b9aa98', 2.2, '#fff0d6', 2.3, 0)],
]

export function lightAt(elevation: number): Light {
  let i = STEPS.findIndex(([e]) => e >= elevation)
  if (i === 0) return STEPS[0][1]
  if (i < 0) return STEPS[STEPS.length - 1][1]
  const [e0, a] = STEPS[i - 1], [e1, b] = STEPS[i], k = (elevation - e0) / (e1 - e0)
  const n = (x: number, y: number) => x + (y - x) * k, c = (x: Rgb, y: Rgb) => x.map((v, j) => n(v, y[j])) as Rgb
  return { low: c(a.low, b.low), high: c(a.high, b.high), sky: c(a.sky, b.sky), ground: c(a.ground, b.ground), ambient: n(a.ambient, b.ambient),
    sun: c(a.sun, b.sun), strength: n(a.strength, b.strength), glow: n(a.glow, b.glow) }
}

/** 0 by day, 1 when lamps burn at full strength. */
export const lampsAt = (elevation: number) => Math.min(1, Math.max(0, -elevation / 4))

/** Share of the windows with light in them, by the clock. */
export function windowsAt(clock: number): number {
  const h = clock / 3600 % 24, at: [number, number][] = [[0, .14], [1, .06], [4.5, .04], [6.5, .3], [9, .3], [16, .3], [18, .42], [21, .42], [23, .22], [24, .14]]
  const i = at.findIndex(([x]) => x > h), [x0, y0] = at[i - 1], [x1, y1] = at[i]
  return y0 + (y1 - y0) * (h - x0) / (x1 - x0)
}
