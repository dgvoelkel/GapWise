import { fmt } from "./logic.ts"

/**
 * One vocabulary for a gap's minutes (heuristic evaluation P1-2):
 *   gap              clock time between two commitments
 *   left             the part of the gap after the planning clock (today only)
 *   usable           after walking and the arrival buffer
 *   still available  after planned activities too
 */
export const gapLength = (left: number, total: number, now?: number) =>
  left < total
    ? `${left} min left of ${total}${now == null ? "" : ` (it’s ${fmt(now)})`}`
    : `${total} min gap`

/** One phrase for a detour of at most a minute (P2-1). */
export const detourLabel = (minutes: number) =>
  minutes <= 1 ? "On your way" : `+${minutes} min detour`

/** Shown wherever a commitment is first met (P2-10). */
export const COMMITMENT_HINT =
  "Classes, meetings, shifts: things you can’t move."
