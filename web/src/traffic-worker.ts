// Plans the other trams away from the main thread: loads all lines once, then answers for every ride.
import { Ride, type LineData } from './ride.ts'
import { withTrip, type Timetable, type Trip } from './timetable.ts'
import { planTraffic, type LineFiles, type Traffic } from './traffic.ts'

export interface Order { id: number; files: [line: string, times: string][]; mine: number; trip?: Trip; day: number }
export interface Plan { id: number; traffic?: Traffic; paths?: number[][]; error?: string }

let files: Promise<LineFiles[]> | null = null
self.onmessage = async (e: MessageEvent<Order>) => {
  const { id, mine, trip, day } = e.data
  try {
    const get = async <T>(url: string) => { const r = await fetch(url); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() as Promise<T> }
    files ??= Promise.all(e.data.files.map(async ([a, b]) => ({ data: await get<LineData>(a), table: await get<Timetable>(b) })))
    const all = await files, data = all[mine].data
    postMessage({ id, traffic: planTraffic(all, mine, new Ride(trip ? withTrip(data, trip) : data), day), paths: all.map(f => f.data.path) } satisfies Plan)
  } catch (err) {
    files = null
    postMessage({ id, error: String(err) } satisfies Plan)
  }
}
