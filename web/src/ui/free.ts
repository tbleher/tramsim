// The panel of the free camera (#frei), a tool for debugging: search, where one is, links. Loaded only when it is asked for.
import './free.css'

export interface Info { lat: number; lon: number; z: number; above?: number; bearing: number; square: string; state: string; speed: number; pace: number }

export class FreePanel {
  private info = document.createElement('pre')
  private osm = document.createElement('a')
  private toggle = document.createElement('button')
  private message = document.createElement('p')

  /** find: goes to a line or stop, and says what went wrong, if anything. */
  constructor(find: (text: string) => Promise<string>, toggle: () => void) {
    const root = document.createElement('section'), form = document.createElement('form'), input = document.createElement('input'), go = document.createElement('button'), copy = document.createElement('button')
    root.id = 'free'
    root.setAttribute('aria-label', 'Freie Kamera')
    input.placeholder = 'Haltestelle oder Linie'
    input.setAttribute('aria-label', 'Haltestelle oder Linie')
    input.setAttribute('list', 'stops')                    // the names of all stops, which the form for connections has too
    go.textContent = 'Los'
    form.append(input, go)
    form.onsubmit = async e => {
      e.preventDefault()
      input.blur()                                       // the keys are for flying again
      this.message.textContent = 'Sucht …'
      this.message.textContent = await find(input.value)
    }
    this.osm.textContent = 'OpenStreetMap'
    this.osm.target = '_blank'
    this.osm.rel = 'noopener noreferrer'
    this.toggle.onclick = () => { this.toggle.blur(); toggle() }
    copy.textContent = 'Link kopieren'
    copy.onclick = async () => {
      copy.blur()
      try { await navigator.clipboard.writeText(location.href); this.message.textContent = 'Link kopiert.' } catch { this.message.textContent = 'Bitte den Link aus der Adresszeile kopieren.' }
    }
    const buttons = document.createElement('div'), help = document.createElement('small')
    buttons.append(this.toggle, copy, this.osm)
    help.textContent = 'W A S D fliegen, E hoch, Q runter, Umschalt schneller, ziehen zum Umsehen, Mausrad für das Tempo'
    this.message.setAttribute('role', 'status')
    root.append(form, this.message, this.info, buttons, help)
    document.body.append(root)
    this.show(null, false)
  }

  /** null while the camera is on the vehicle. */
  show(i: Info | null, riding: boolean) {
    this.toggle.hidden = !riding
    this.toggle.textContent = i ? 'Zum Fahrzeug (F)' : 'Kamera lösen (F)'
    this.info.hidden = this.osm.hidden = !i
    if (!i) return
    const at = `${i.lat.toFixed(6)}, ${i.lon.toFixed(6)}`
    this.info.textContent = [at, `Höhe ${i.z.toFixed(1)} m${i.above === undefined ? '' : `, ${i.above.toFixed(1)} über Grund`}`, `Blick ${i.bearing.toFixed(0)}°, Tempo ${i.speed.toFixed(0)} m/s`,
      `Quadrat ${i.square} (${i.state})`, `${i.pace.toFixed(0)} ms je Bild`].join('\n')
    this.osm.href = `https://www.openstreetmap.org/?mlat=${i.lat.toFixed(6)}&mlon=${i.lon.toFixed(6)}#map=19/${i.lat.toFixed(6)}/${i.lon.toFixed(6)}`
  }
}
