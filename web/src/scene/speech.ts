// The voice that announces the stops: one that is installed on the device. Online voices of the browser are never used, they would send the names to their maker.

let saying: SpeechSynthesisUtterance | null = null        // kept, or some browsers drop it half way

function voice(): SpeechSynthesisVoice | undefined {
  const german = globalThis.speechSynthesis?.getVoices().filter(v => v.localService && /^de\b/i.test(v.lang)) ?? []
  return german.find(v => /^de[-_]DE/i.test(v.lang) && v.default) ?? german.find(v => /^de[-_]DE/i.test(v.lang)) ?? german[0]
}
export const canSpeak = () => !!voice()

export function say(text: string) {
  const v = voice()
  if (!v) return
  speechSynthesis.cancel()
  saying = new SpeechSynthesisUtterance(text)
  saying.voice = v
  saying.lang = v.lang
  speechSynthesis.speak(saying)
}
export function hush() {
  if (!saying) return
  saying = null
  speechSynthesis.cancel()
}
/** To be called in a click: Safari only speaks later on if it has spoken then. It also makes browsers load their list of voices. */
export function allowSpeech() {
  if (!globalThis.speechSynthesis) return
  speechSynthesis.getVoices()
  const nothing = new SpeechSynthesisUtterance(' ')
  nothing.volume = 0
  if (voice()) speechSynthesis.speak(nothing)
}
