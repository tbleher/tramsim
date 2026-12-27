// Plans the other trams and the departure displays away from the main thread. Loads only the lines near the ride, each once.
import type { TrafficLight } from '../model/lights.ts'
import { Ride, type LineData } from '../model/ride.ts'
import { planPlatforms, renumber, type Platform } from '../model/departures.ts'
import { withTrip, type Timetable, type Trip } from '../model/timetable.ts'
import { planTraffic, type LineFiles, type Stand, type Traffic } from '../model/traffic.ts'

/** near: indices of the lines to plan with, files: their addresses, in the same order. */
export interface Order { id: number; near: number[]; files: [line: string, times: string][]; mine: number; trip?: Trip; day: number; stand?: Stand }
export interface Way { line: number; path: number[]; stops: number[]; lights: TrafficLight[] }
export interface Plan { id: number; traffic?: Traffic; platforms?: Platform[]; paths?: Way[]; error?: string }

const loaded = new Map<number, Promise<LineFiles>>()
const get = async <T>(url: string) => { const r = await fetch(url); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() as Promise<T> }
function load(line: number, [data, table]: [string, string]) {
  let p = loaded.get(line)
  if (!p) {
    loaded.set(line, p = Promise.all([get<LineData>(data), get<Timetable>(table)]).then(([data, table]) => ({ data, table })))
    p.catch(() => loaded.delete(line))                  // the next ride tries again
  }
  return p
}
self.onmessage = async (e: MessageEvent<Order>) => {
  const { id, near, files, mine, trip, day, stand } = e.data
  try {
    const all = await Promise.all(near.map((line, i) => load(line, files[i]))), me = near.indexOf(mine), data = all[me].data
    const ride = new Ride(trip ? withTrip(data, trip) : data), traffic = planTraffic(all, me, ride, day, stand), platforms = planPlatforms(all, me, ride, day, traffic)
    renumber(near, traffic, platforms)
    postMessage({ id, traffic, platforms, paths: all.map(({ data }, i) => ({ line: near[i], path: data.path, stops: data.stops.map(s => s.s), lights: data.lights ?? [] })) } satisfies Plan)
  } catch (err) {
    postMessage({ id, error: String(err) } satisfies Plan)
  }
}
