// Jumps in time within a ride. Everything is a function of the time, so going back shows the same moment again.

export const APPROACH = 6             // s before the arrival: one still sees the last metres into the stop
const BACK = 10                       // s

/** When the next stop up to `last` is just ahead; null if there is none. Always later than t: pressed twice, it goes two stops on. */
export function nextArrival(arrivals: readonly number[], t: number, last: number): number | null {
  for (let k = 0; k <= last; k++) if (arrivals[k] - APPROACH > t + .05) return arrivals[k] - APPROACH
  return null
}
/** Ten seconds as they passed for the player, longer when the ride is played faster. */
export const before = (t: number, rate: number, first: number) => Math.max(Math.min(first, t), t - BACK * rate)
