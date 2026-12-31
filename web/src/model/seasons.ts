// What the season changes: the date for the sun, the trees and the green ground. Pure rules, no rendering.

export type Season = 'spring' | 'summer' | 'autumn' | 'winter'
export const SEASONS: Record<Season, { name: string; month: number; day: number }> = {
  spring: { name: 'Frühling', month: 4, day: 25 },
  summer: { name: 'Sommer', month: 6, day: 21 },
  autumn: { name: 'Herbst', month: 10, day: 20 },
  winter: { name: 'Winter', month: 12, day: 21 },
}

/** The season by the look of the trees in Munich, not by the calendar; the date is read in UTC. */
export function seasonOf(date: Date): Season {
  const k = 100 * (date.getUTCMonth() + 1) + date.getUTCDate()
  return k < 401 || k > 1120 ? 'winter' : k < 521 ? 'spring' : k < 1001 ? 'summer' : 'autumn'
}
/** The day that stands for a season. */
export const dateOf = (s: Season, year: number) => new Date(Date.UTC(year, SEASONS[s].month - 1, SEASONS[s].day))

const EVERGREEN = .12                 // share of the trees, invented: the data does not say
const LEAVES: Record<'spring' | 'autumn', string[]> = {
  spring: ['#9dbb5c', '#8fb354', '#a9c068', '#86a950', '#b3c56c', '#94b660', '#a2bd58', '#8cae5a', '#9ab862', '#f0dfe0', '#e9c3cd'],      // the last ones in blossom
  autumn: ['#d0a53c', '#c98a34', '#b96a30', '#a4592f', '#d9b750', '#94733f', '#a39a48', '#8f9a4c', '#c27a30'],
}
/** How one tree looks; dice: 0 to 1, always the same for the same tree. Without a colour it has its summer leaves. */
export function treeLook(season: Season, dice: number): { bare: boolean; color?: string } {
  if (season === 'summer') return { bare: false }
  if (dice < EVERGREEN) return { bare: false, color: '#58764a' }
  if (season === 'winter') return { bare: true }
  const l = LEAVES[season]
  return { bare: false, color: l[Math.min(l.length - 1, Math.floor((dice - EVERGREEN) / (1 - EVERGREEN) * l.length))] }
}

/** Colours of the ground, with what stands on the fields then: rape in blossom in spring, bare soil before the maize and after the harvest. They are those that differ from summer, see GROUND in workers/chunk-worker.ts. */
export const GREENS: Record<Season, Record<string, string>> = {
  spring: { grass: '#93b765', wood: '#7a9a58', garden: '#9fbf6c', grasstrack: '#8aad5e',
    wheat: '#84a857', barley: '#90b260', maize: '#a68f70', rape: '#dfcd4c', clover: '#7fab59', heath: '#a5a873', orchard: '#9bbb6b' },
  summer: {},
  autumn: { grass: '#98a467', wood: '#9a8452', garden: '#a6a86c', pitch: '#abb185', grasstrack: '#909c60',
    wheat: '#a18b6c', barley: '#95a266', maize: '#bfad80', rape: '#80995a', clover: '#8f9f61', heath: '#a79668', orchard: '#a1a366' },
  winter: { grass: '#9a9d72', wood: '#84775a', garden: '#a3a27b', pitch: '#acae8c', grasstrack: '#929569',
    wheat: '#96976d', barley: '#92976b', maize: '#94826d', rape: '#878f63', clover: '#959a6f', heath: '#9b8f70', orchard: '#9b9b74' },
}
