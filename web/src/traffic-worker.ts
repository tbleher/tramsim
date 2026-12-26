// Plans the other trams and the departure displays away from the main thread: loads all lines once, then answers for every ride.
import { Ride, type LineData } from './ride.ts'
import { planPlatforms, type Platform } from './departures.ts'
import { withTrip, type Timetable, type Trip } from './timetable.ts'
import { planTraffic, type LineFiles, type Stand, type Traffic } from './traffic.ts'

export interface Order { id: number; files: [line: string, times: string][]; mine: number; trip?: Trip; day: number; stand?: Stand }
export interface Plan { id: number; traffic?: Traffic; platforms?: Platform[]; paths?: number[][]; error?: string }

let files: Promise<LineFiles[]> | null = null
self.onmessage = async (e: MessageEvent<Order>) => {
  const { id, mine, trip, day, stand } = e.data
  try {
    const get = async <T>(url: string) => { const r = await fetch(url); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() as Promise<T> }
    files ??= Promise.all(e.data.files.map(async ([a, b]) => ({ data: await get<LineData>(a), table: await get<Timetable>(b) })))
    const all = await files, data = all[mine].data
    const ride = new Ride(trip ? withTrip(data, trip) : data), traffic = planTraffic(all, mine, ride, day, stand)
    postMessage({ id, traffic, platforms: planPlatforms(all, mine, ride, day, traffic), paths: all.map(f => f.data.path) } satisfies Plan)
  } catch (err) {
    files = null
    postMessage({ id, error: String(err) } satisfies Plan)
  }
}
