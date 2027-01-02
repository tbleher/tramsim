// The page as an installed app: how to install it, and a notice when a newer version is online.
import { outdated } from '../model/version.ts'

interface InstallEvent extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> }
declare global { interface Window { installable?: InstallEvent } }

const installed = () => ['fullscreen', 'standalone', 'minimal-ui'].some(m => matchMedia(`(display-mode: ${m})`).matches && !(m === 'fullscreen' && document.fullscreenElement)) || (navigator as { standalone?: boolean }).standalone === true

/** The line on the start page: a button where the browser can do it, else what to tap on iPhone and iPad; nothing where there is no way. */
export function offerInstall(box: HTMLElement) {
  const button = box.querySelector('button')!, steps = box.querySelector<HTMLElement>('#applesteps')!, apple = (navigator as { standalone?: boolean }).standalone !== undefined && navigator.maxTouchPoints > 0   // not on a Mac, where the steps are others
  const show = () => {
    const ask = window.installable
    box.hidden = installed() || !ask && !apple
    button.hidden = !ask; steps.hidden = !!ask
  }
  button.onclick = async () => {
    const ask = window.installable
    if (!ask) return
    window.installable = undefined                                  // it can be used only once; the browser sends another one
    await ask.prompt()
    show()
  }
  addEventListener('beforeinstallprompt', show)                     // kept by the script in index.html, which is there earlier
  addEventListener('appinstalled', () => { window.installable = undefined; box.hidden = true })
  show()
}

const PAUSE = 20 * 60e3        // ms between two questions to the server
/** Asks when the page comes back to the front and now and then; calls 'found' once. */
export function watchVersion(found: () => void) {
  const mine = document.querySelector('script[type="module"][src]')?.getAttribute('src')
  let asked = Date.now(), known = false
  const ask = async () => {
    if (known || document.hidden || Date.now() - asked < PAUSE) return
    asked = Date.now()
    try {
      const r = await fetch('./', { cache: 'no-cache' })
      if (r.ok && !known && outdated(mine, await r.text())) { known = true; found() }
    } catch { /* no connection: later */ }
  }
  document.addEventListener('visibilitychange', ask)
  setInterval(ask, 60e3)
}
