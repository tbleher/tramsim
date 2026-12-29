// What the voice in the vehicle says. Pure, so it can be tested with the names of all stops.
// The recordings are made by tools/make_voice.py.
import { destination, tripOf, type Timetable } from './timetable.ts'

/** Abbreviations in the names of stops, as they are spoken. Only those that are certain; other dots are just left out. */
const WORDS: [RegExp, string][] = [
  [/H\.-Stießb\.-/g, 'Hans-Stießberger-'], [/\(Schl\.\)/g, '(Schleife)'], [/\bA\.-Stifter/g, 'Adalbert-Stifter'], [/\bMittenh\./g, 'Mittenheimer'], [/\bGr\.$/g, 'Graben'],
  [/\(U, Tram\)/g, ''], [/\(S\)/g, 'Bahnhof'],
  [/\bSt\.[ -]?(?=[A-ZÄÖÜ])/g, 'Sankt '], [/([a-zäöüß])-St$/g, '$1-Straße'],
  [/Str(\.|\b)/g, 'Straße '], [/str\./g, 'straße '], [/pl\./g, 'platz '], [/\bBf(\.|\b)/g, 'Bahnhof '],
  [/\bDr\./g, 'Doktor'], [/\bBgm\./g, 'Bürgermeister'], [/\bv\.|-v-/g, ' von '],
  [/\bBogenh\./g, 'Bogenhausen'], [/\bKarlsf\./g, 'Karlsfeld'], [/\bPuchh\./g, 'Puchheim'], [/\bOberschleißh\./g, 'Oberschleißheim'],
  [/\bFriedh\./g, 'Friedhof'], [/\bKerschenst\./g, 'Kerschensteiner'], [/\bWernh\./g, 'Wernher'], [/\bHelmholtz-Z\./g, 'Helmholtz-Zentrum'],
]

export function spoken(name: string): string {
  for (const [from, to] of WORDS) name = name.replace(from, to)
  return name.replace(/-?\/|[()]/g, ', ').replace(/\./g, ' ').replace(/\s+/g, ' ').replace(/ ?-(?= )|(?<= )-/g, '').replace(/\s*,(\s*,)*\s*/g, ', ').replace(/ -|- /g, ' ').replace(/^[, ]+|[, ]+$/g, '')
}

/** end: the vehicle goes no further; change: line and direction of the next vehicle; there: the passenger's destination. One recording per sentence. */
export function announcement(stop: string, { end = false, change, there = false }: { end?: boolean; change?: { line: string; to: string }; there?: boolean } = {}): string[] {
  return [`Nächster Halt: ${spoken(stop)}.`, ...end ? ['Endstation. Bitte alle aussteigen.'] : [],
    ...change ? [`Umsteigen zur Linie ${change.line}.`, `Richtung ${spoken(change.to)}.`] : [], ...there && !end ? ['Hier aussteigen.'] : []]
}
/** Name of the file with a sentence: a checksum (FNV-1a), so that a changed text never finds an old file. */
export function clip(sentence: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < sentence.length; i++) h = Math.imul(h ^ sentence.charCodeAt(i), 0x01000193)
  return `${(h >>> 0).toString(16).padStart(8, '0')}.mp3`
}
/** Everything that is ever said. */
export function sentences(lines: { line: string; stops: string[]; headsign: string }[], tables: Timetable[]): string[] {
  const all = new Set<string>()
  lines.forEach((l, i) => {
    const ends = tables[i].profiles.map((_, p) => destination(l, tripOf(tables[i], p, 0)))
    for (const to of new Set(ends)) for (const s of announcement(l.stops[0], { change: { line: l.line, to } })) all.add(s)
    for (const stop of l.stops) for (const s of [...announcement(stop, { end: true }), ...announcement(stop, { there: true })]) all.add(s)
  })
  return [...all].sort()
}
