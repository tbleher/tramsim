// The groups of lines on the start page, and the search by number. Pure, so it can be tested alone.

export const GROUPS = ['Tram', 'Metrobus', 'Stadtbus', 'Regional', 'Nacht'] as const
export type Group = typeof GROUPS[number]

/** Express buses go with the Metrobus, those of the regional lines with these, the museum line O7 with the Stadtbus. */
export function groupOf(line: string, bus = false): Group {
  if (line.startsWith('N')) return 'Nacht'
  if (!bus) return 'Tram'
  if (Number(line.replace(/^\D/, '')) >= 200) return 'Regional'
  return line.startsWith('X') || Number(line) < 100 ? 'Metrobus' : 'Stadtbus'
}

/** Lines that begin with what was typed, with or without their letter: 18 finds 18 and 185, 40 finds N40. The line itself comes first. */
export function findLines(names: string[], typed: string): string[] {
  const text = typed.replace(/\s/g, '').toUpperCase()
  if (!text) return []
  const hits = names.filter(n => n.startsWith(text) || n.replace(/^\D+/, '').startsWith(text))
  return hits.includes(text) ? [text, ...hits.filter(n => n !== text)] : hits
}
