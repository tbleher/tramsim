// The free camera for debugging (#frei): flying, its place in the address, and what was typed into its search. Pure, without the page.

/** x east, y north, z up, in metres from the origin of the data; heading: 0 is north, positive to the left; pitch: positive up. */
export interface Eye { x: number; y: number; z: number; heading: number; pitch: number }

export const SPEEDS = [1, 250] as const, FAST = 4           // m/s, and how much faster with Shift
export const KEYS: Record<string, [right: number, ahead: number, up: number]> = {
  KeyW: [0, 1, 0], KeyS: [0, -1, 0], KeyA: [-1, 0, 0], KeyD: [1, 0, 0], KeyE: [0, 0, 1], KeyQ: [0, 0, -1],        // by place on the keyboard, whatever its language
}

/** Where the eye is after flying `way` metres with these keys held. Forwards is where one looks, up is always straight up. */
export function fly(e: Eye, held: Iterable<string>, way: number): Eye {
  let right = 0, ahead = 0, up = 0
  for (const k of held) if (KEYS[k]) { right += KEYS[k][0]; ahead += KEYS[k][1]; up += KEYS[k][2] }
  const s = Math.sin(e.heading), c = Math.cos(e.heading), flat = Math.cos(e.pitch)
  const x = right * c - ahead * s * flat, y = right * s + ahead * c * flat, z = up + ahead * Math.sin(e.pitch), l = Math.hypot(x, y, z)
  return l < 1e-6 ? e : { ...e, x: e.x + x / l * way, y: e.y + y / l * way, z: e.z + z / l * way }
}
export const bearing = (heading: number) => ((-heading * 180 / Math.PI) % 360 + 360) % 360

/** For the address, in the map grid, as the origin moves with new lines: easting_northing_height_bearing_pitch. */
export const eyeToText = (e: Eye, [ox, oy]: readonly number[]) =>
  [(ox + e.x).toFixed(2), (oy + e.y).toFixed(2), e.z.toFixed(2), bearing(e.heading).toFixed(1), (e.pitch * 180 / Math.PI).toFixed(1)].join('_')
export function eyeFromText(text: string | null, [ox, oy]: readonly number[]): Eye | null {
  const p = (text ?? '').split('_').map(v => v === '' ? NaN : Number(v))
  if (p.length !== 5 || !p.every(Number.isFinite)) return null
  return { x: p[0] - ox, y: p[1] - oy, z: p[2], heading: -p[3] * Math.PI / 180, pitch: p[4] * Math.PI / 180 }
}

/** The rides, and their stops to begin at, that fit a line or the name of a stop. */
export function places(lines: { line: string; stops: string[] }[], text: string): { ride: number; stop: number }[] {
  const plain = (s: string) => s.trim().toLowerCase(), wish = plain(text), number = wish.replace(/^(linie|tram|bus)\s+/, '')
  if (!wish) return []
  const own = lines.flatMap((l, ride) => plain(l.line) === number ? [{ ride, stop: 0 }] : [])
  if (own.length) return own
  const names = [...new Set(lines.flatMap(l => l.stops))]
  const name = names.find(n => plain(n) === wish) ?? names.find(n => plain(n).startsWith(wish)) ?? names.find(n => plain(n).includes(wish))
  return lines.flatMap((l, ride) => { const stop = name === undefined ? -1 : l.stops.indexOf(name); return stop >= 0 && stop < l.stops.length - 1 ? [{ ride, stop }] : [] })
}
