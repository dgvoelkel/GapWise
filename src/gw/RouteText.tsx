import { Footprints } from "lucide-react"
import { type Eval, type Gap } from "./logic"

/** The route in words, for when the map can't be drawn. */
export default function RouteText({
  gap,
  evaluations,
  startTitle,
}: {
  gap: Gap
  evaluations: Eval[]
  /** Omitted when the walk starts from a planned activity, not a commitment. */
  startTitle?: string
}) {
  const last = evaluations.at(-1)
  return (
    <p className="route-text" aria-label="Route in words">
      <Footprints size={15} aria-hidden="true" />
      <span>
        <b>Start:</b> {startTitle && `${startTitle}, `}
        {gap.prev.location}
        {evaluations.map((e) => (
          <span key={e.a.id}>
            {" "}
            → {e.t1} min → <b>{e.a.title}</b>, {e.loc}
          </span>
        ))}{" "}
        → {last ? last.t2 : gap.travel} min → <b>Next:</b> {gap.next.title},{" "}
        {gap.next.location}
      </span>
    </p>
  )
}
