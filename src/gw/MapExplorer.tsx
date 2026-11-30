import { ArrowLeft, CalendarDays } from "lucide-react"
import { type Eval, type Gap, DAYS, allGaps, fmt, futureGap, gapAtTime } from "./logic"
import { type State } from "./state"
import { gapLength } from "./copy"
import { type GapFigures } from "./plan-time"
import { type GapActions } from "./GapWorkspace"
import MapPanel, { type Selection } from "./MapPanel"
import { Button } from "./ui"

export default function MapExplorer({
  state,
  gap,
  figures,
  planned,
  remaining = false,
  selection,
  actions,
  onGap,
  onCommitment,
  onPlan,
  onReturn,
  returnLabel,
  onLabels,
}: {
  state: State
  gap?: Gap
  /** Minutes for the whole gap, plan included (same source as Right Now and Plan). */
  figures?: GapFigures
  /** Activities already planned in this gap, in order. */
  planned: Eval[]
  /** True when `gap` is only the free part left beside a plan. */
  remaining?: boolean
  selection: Selection
  actions: GapActions
  onGap: (g: Gap) => void
  onCommitment: (id: string) => void
  onPlan: () => void
  onLabels: (show: boolean) => void
  onReturn?: () => void
  returnLabel?: string
}) {
  const gaps = allGaps(state.cs, state.prefs).filter((g) =>
    futureGap(g, state.now),
  )
  return (
    <main className="workspace-page map-page">
      <header className="page-heading">
        <div>
          <div className="section-kicker">Tulane · Uptown campus</div>
          <h1>Map</h1>
          <p>Your activity, your full route, and where you need to be next.</p>
        </div>
        {onReturn ? (
          <Button variant="secondary" onClick={onReturn}>
            <ArrowLeft size={15} />
            {returnLabel ?? "Return to gap"}
          </Button>
        ) : (
          <Button variant="secondary" onClick={onPlan}>
            <CalendarDays size={15} />
            Plan this gap
          </Button>
        )}
      </header>
      <section className="map-context-bar">
        <label>
          <span>Explore a gap</span>
          <select
            aria-label="Map gap"
            value={gap?.key ?? ""}
            onChange={(e) => {
              const g = gaps.find((g) => g.key === e.target.value)
              if (g) onGap(g.day === 0 ? gapAtTime(g, state.now) : g)
            }}
          >
            {!gap && <option value="">Select a gap</option>}
            {gaps.map((g) => (
              <option value={g.key} key={g.key}>
                {DAYS[g.day]} · {fmt(g.start)}–{fmt(g.end)} · {g.prev.location}{" "}
                → {g.next.location}
              </option>
            ))}
          </select>
        </label>
        {gap && figures && (
          <div className="map-gap-figures">
            {figures.hasPlan ? (
              <>
                <b>{figures.stillAvailable} min still available</b>
                <span>
                  {remaining && figures.stillAvailable !== gap.usable
                    ? `${gap.usable} of it in ${fmt(gap.start)}–${fmt(gap.end)}`
                    : `${figures.usable} usable before your planned activities`}
                </span>
              </>
            ) : (
              <>
                <b>{figures.usable} min usable</b>
                <span>
                  {gapLength(figures.left, figures.total)} − {gap.travel} min
                  walking − {gap.buffer} min buffer
                </span>
              </>
            )}
          </div>
        )}
        <Button variant="secondary" onClick={onPlan}>
          Plan this gap
        </Button>
      </section>
      {!gap && (
        <p className="muted">
          Select or add commitments in Plan to compare routes with an available
          gap.
        </p>
      )}
      <MapPanel
        state={state}
        gap={gap}
        planned={planned}
        selection={selection}
        actions={actions}
        onGap={onGap}
        onCommitment={onCommitment}
        onPlan={onPlan}
        onLabels={onLabels}
        full
      />
    </main>
  )
}
