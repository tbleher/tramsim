// "Fehler melden": sends what the player wrote, a picture and details to the script for error reports on our web server, which makes a mail of it.
// The script belongs to another game, car-3d-world (tools/server/report.py), and works for all games there. Nothing is sent before "Senden".

const GAME = 'Tram München'
const SERVER: string = import.meta.env.VITE_REPORT ?? '/fehlerbericht'
const WIDTH = 1280                    // of the picture at most; the script takes 3 MB in all
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

const troubles: string[] = []         // the last errors of the page
const note = (text: string) => { troubles.push(`${new Date().toISOString().slice(11, 19)} ${text}`.slice(0, 500)); if (troubles.length > 20) troubles.shift() }
addEventListener('error', e => note(`${e.message} (${e.filename}:${e.lineno})`))
addEventListener('unhandledrejection', e => note(`Promise: ${e.reason instanceof Error ? e.reason.stack ?? e.reason.message : e.reason}`))
$('view').addEventListener('webglcontextlost', () => note('WebGL context lost'))

/** A smaller copy; of the 3D view only right after drawing it, later the browser has emptied it. */
export function copyOf(source: HTMLCanvasElement): HTMLCanvasElement {
  const copy = document.createElement('canvas'), k = Math.min(1, WIDTH / Math.max(source.width, source.height, 1))
  copy.width = Math.max(1, Math.round(source.width * k))
  copy.height = Math.max(1, Math.round(source.height * k))
  copy.getContext('2d', { alpha: false })!.drawImage(source, 0, 0, copy.width, copy.height)
  return copy
}
/** Without a usable picture the report goes without one: the script would refuse all of it. */
function pack(name: string, picture: HTMLCanvasElement) {
  const [head, base64] = picture.toDataURL('image/jpeg', .85).split(',')
  return head === 'data:image/jpeg;base64' && base64.startsWith('/9j/') ? [{ name, base64 }] : []
}

export interface Report { info: string; view: HTMLCanvasElement; map?: HTMLCanvasElement }
const dialog = $<HTMLDialogElement>('report'), text = $<HTMLTextAreaElement>('what'), status = $('sent'), send = $<HTMLButtonElement>('send'), cancel = $('unsent')
let report: Report | null = null

export const reporting = () => dialog.open
export function openReport(r: Report, closed: () => void) {
  report = troubles.length ? { ...r, info: `${r.info}\n\nFehler der Seite:\n${troubles.join('\n')}` } : r
  status.textContent = ''
  send.hidden = text.disabled = false
  cancel.textContent = 'Abbrechen'
  r.view.setAttribute('role', 'img')
  r.view.setAttribute('aria-label', 'Das Bild, das mitgeschickt wird')
  $('shot').replaceChildren(r.view)
  $('details').textContent = report.info
  dialog.addEventListener('close', closed, { once: true })
  dialog.showModal()
  text.focus()
}
cancel.onclick = () => dialog.close()               // what was written stays for the next time
send.onclick = async () => {
  if (!report || send.disabled) return
  const mine = report
  send.disabled = text.disabled = true
  status.textContent = 'Wird gesendet …'
  const problem = await post(mine)
  send.disabled = false
  if (!problem) text.value = ''
  if (report !== mine) return                         // closed and opened again meanwhile
  text.disabled = !problem
  send.hidden = !problem
  if (!problem) cancel.textContent = 'Schließen'
  status.textContent = problem || 'Danke! Deine Meldung ist angekommen.'
}
/** What went wrong, for the player; '' if the report has arrived. */
async function post({ info, view, map }: Report): Promise<string> {
  let res: Response
  try {
    const files = [...pack('screenshot.jpg', view), ...map ? pack('map.jpg', map) : []]
    res = await fetch(SERVER, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(45000),
      body: JSON.stringify({ game: GAME, version: __BUILD__, message: text.value, info, files }) })
  } catch { return 'Keine Verbindung zum Server. Bist du online?' }
  if (res.ok) return ''
  if (res.status === 429) return 'Gerade kommen zu viele Meldungen an. Bitte versuche es später noch einmal.'
  const reason = await res.json().then(a => `: ${a.error}`, () => '')       // English, for the developer
  return `Der Server hat die Meldung nicht angenommen (Fehler ${res.status}${reason}).`
}
