// The part of the start page that looks for connections between two stops.
import type { Index } from '../model/format.ts'
import { Network, stopNamed, walkTime, type Journey } from '../model/journeys.ts'
import { arrival, departure, destination, nightOf, type Timetable } from '../model/timetable.ts'

interface Tools {
  index: Index
  times: (file: string) => Promise<Timetable>
  day: () => number
  clock: (s: number) => string
  paint: (badge: HTMLElement, color: string) => void
  start: (j: Journey, day: number) => void
}
const NIGHT = 4.5 * 3600            // s; earlier times mean the night after the chosen day, as in the lists of departures

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') => {
  const e = document.createElement(tag)
  e.textContent = text
  if (className) e.className = className
  return e
}
export const metres = (m: number) => `${Math.max(10, Math.round(m / 10) * 10)} m`

export class Planner {
  private form = document.getElementById('route') as HTMLFormElement
  private from = document.getElementById('from') as HTMLInputElement
  private to = document.getElementById('to') as HTMLInputElement
  private time = document.getElementById('time') as HTMLInputElement
  private list = document.getElementById('journeys')!
  private network?: Promise<Network>
  private asked = 0
  private tools: Tools

  constructor(tools: Tools, now: number) {
    this.tools = tools
    const names = [...new Set(tools.index.lines.flatMap(l => l.stops))].sort((a, b) => a.localeCompare(b, 'de'))
    document.getElementById('stops')!.replaceChildren(...names.map(n => new Option(n, n)))
    this.time.value = tools.clock(now)
    this.form.onsubmit = e => { e.preventDefault(); this.search() }
    document.getElementById('swap')!.onclick = () => {
      [this.from.value, this.to.value] = [this.to.value, this.from.value]
      this.again()
    }
  }

  /** Repeat the search when something on the page has changed, but only if there was one. */
  again() { if (this.list.childElementCount) this.search() }

  async search() {
    const id = ++this.asked, { index, times, day } = this.tools
    this.say('Verbindungen werden gesucht …')
    try {
      this.network ??= Promise.all(index.lines.map(l => times(l.times))).then(t => new Network(index.lines, t))
      const net = await this.network
      if (id !== this.asked) return
      const ends = [this.from, this.to].map(input => {
        const name = stopNamed(net.names, input.value)
        if (name) input.value = name
        return name
      })
      const [from, to] = ends
      if (!from || !to) {
        const wrong = from ? this.to : this.from
        wrong.focus()
        return this.say(wrong.value.trim() ? `Die Haltestelle „${wrong.value.trim()}“ gibt es hier nicht. Bitte einen Namen aus der Liste wählen.` : 'Bitte Start und Ziel eingeben.')
      }
      if (from === to) return this.say('Start und Ziel sind gleich.')
      const [h, m] = (this.time.value || '12:00').split(':').map(Number), clock = h * 3600 + m * 60
      const found = net.find(from, to, day(), clock < NIGHT ? clock + 86400 : clock)
      if (!found.length) return this.say('Für diese Zeit gibt es keine Verbindung mit höchstens drei Umstiegen. Bitte eine andere Abfahrt oder einen anderen Tag wählen.')
      const chosen = day()
      this.list.replaceChildren(...found.map(j => this.card(j, from, to, chosen)))
    } catch (e) {
      this.network = undefined
      if (id === this.asked) this.say(`Der Fahrplan konnte nicht geladen werden (${(e as Error).message}). Bitte noch einmal versuchen.`)
    }
  }

  private say(text: string) { this.list.replaceChildren(make('p', text)) }

  private card(j: Journey, from: string, to: string, day: number) {
    const { index, clock, paint, start } = this.tools
    const b = make('button', '', 'card journey'), head = make('span', '', 'summary'), lines = make('span', '', 'chain'), steps = make('ol')
    const night = nightOf(j.leave, day), changes = j.legs.length - 1
    head.append(make('strong', `${clock(j.leave)} – ${clock(j.arrive)}${night && ` (${night})`}`),
      make('span', `${Math.round((j.arrive - j.leave) / 60)} Min., ${changes ? `${changes} ${changes > 1 ? 'Umstiege' : 'Umstieg'}` : 'ohne Umstieg'}`))
    const step = (time: number, text: string) => {
      const li = make('li')
      li.append(make('time', clock(time)), make('span', text))
      steps.append(li)
    }
    let place = from, at = j.leave
    for (const leg of j.legs) {
      const l = index.lines[leg.line], badge = make('span', l.line, 'badge')
      paint(badge, l.color)
      lines.append(badge)
      if (l.stops[leg.from] !== place) step(at, `${metres(leg.walk)} zu Fuß zu ${l.stops[leg.from]}`)
      step(departure(leg.trip, leg.from), `${l.stops[leg.from]}: ${l.bus ? 'Bus' : 'Tram'} ${l.line} Richtung ${destination(l, leg.trip)}`)
      place = l.stops[leg.to]
      at = arrival(leg.trip, leg.to)
    }
    if (place !== to) step(at, `${place}: ${metres(j.walk)} zu Fuß`)
    step(at + walkTime(j.walk), `${to}: Ziel`)
    b.append(head, lines, steps)
    b.onclick = () => start(j, day)
    return b
  }
}
