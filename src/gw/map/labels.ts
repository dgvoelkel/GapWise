/** Places building names around their pins so no two names overlap. */
export type LabelBox = {
  id: string
  /** Pin group center, in map pixels. */
  x: number
  y: number
  /** Half the size of the pin group the label belongs to. */
  halfW: number
  halfH: number
  /** Size of the label itself. */
  w: number
  h: number
}
type Rect = { l: number; t: number; r: number; b: number }
const rect = (x: number, y: number, w: number, h: number): Rect => ({
  l: x - w / 2,
  t: y - h / 2,
  r: x + w / 2,
  b: y + h / 2,
})
const overlap = (a: Rect, b: Rect, pad = 1) =>
  a.l < b.r + pad && a.r > b.l - pad && a.t < b.b + pad && a.b > b.t - pad

export function arrangeLabels(
  boxes: LabelBox[],
  size: { width: number; height: number },
): Record<string, { x: number; y: number }> {
  const pins = boxes.map((b) => rect(b.x, b.y, b.halfW * 2, b.halfH * 2))
  const crowding = (b: LabelBox) =>
    Math.min(
      ...boxes
        .filter((o) => o !== b)
        .map((o) => Math.hypot(o.x - b.x, o.y - b.y)),
      Infinity,
    )
  const placed: Rect[] = []
  const out: Record<string, { x: number; y: number }> = {}
  // The most crowded names choose first; the rest have room to move.
  for (const b of [...boxes].sort((a, c) => crowding(a) - crowding(c))) {
    let best = { x: 0, y: -(b.halfH + b.h / 2 + 3) }
    let bestCost = Infinity
    for (let ring = 0; ring < 8 && bestCost > 0; ring++) {
      const gap = 3 + ring * 9
      const dx = b.halfW + gap + b.w / 2
      const dy = b.halfH + gap + b.h / 2
      const slide = b.w / 3
      for (const [x, y] of [
        [0, -dy],
        [0, dy],
        [dx, 0],
        [-dx, 0],
        [slide, -dy],
        [-slide, -dy],
        [slide, dy],
        [-slide, dy],
        [dx, -dy],
        [-dx, -dy],
        [dx, dy],
        [-dx, dy],
      ]) {
        const r = rect(b.x + x, b.y + y, b.w, b.h)
        const outside =
          r.l < 2 || r.t < 2 || r.r > size.width - 2 || r.b > size.height - 2
        const cost =
          placed.filter((p) => overlap(r, p)).length * 1000 +
          (outside ? 100 : 0) +
          pins.filter((p) => overlap(r, p)).length * 10
        if (cost < bestCost) {
          best = { x, y }
          bestCost = cost
          if (!cost) break
        }
      }
    }
    placed.push(rect(b.x + best.x, b.y + best.y, b.w, b.h))
    out[b.id] = best
  }
  return out
}
