import { useRef, useState } from "react"
import { ArrowRight, Check, Flag, Footprints, LocateFixed, MapPin, Tag, X } from "lucide-react"
import {
  type Eval,
  type Gap,
  LOC_NAMES,
  atLocation,
  categoryOf,
  deadlineLabel,
  evaluate,
  rank,
} from "./logic"
import { type State, assignedSequence, availableActivities } from "./state"
import { remainingWindow } from "./plan-time"
import CampusMapGL, {
  type MapPin as MapPinSpec,
  type MapPopup,
  type MapStatus,
  routeLegs,
} from "./map/CampusMapGL"
import RouteText from "./RouteText"
import { MAP_FILTERS, type MapFilter, activityIcon, matchesFilter } from "./map/filters"
import { FitBadge, PriorityTag } from "./components"
import { type GapActions } from "./GapWorkspace"
import { detourLabel } from "./copy"
import { Button } from "./ui"

export type Selection = {
  id: string
  location?: string
}
export function selectedEvaluation(
  state: State,
  g: Gap | undefined,
  selection: Selection,
): Eval | undefined {
  const a = state.acts.find((a) => a.id === selection.id && !a.done)
  if (!a || !g) return undefined
  return evaluate(atLocation(a, selection.location), g, state.prefs)
}
/** Touch screens have no hover, so names are shown unless turned off. */
const touchOnly = () => !window.matchMedia?.("(hover: hover)").matches

export default function MapPanel({
  state,
  gap,
  planned,
  selection,
  actions,
  onPlan,
  onLabels,
  full = false,
}: {
  state: State
  gap?: Gap
  planned: Eval[]
  selection: Selection
  actions: GapActions
  onGap: (g: Gap) => void
  onCommitment: (id: string) => void
  onPlan: () => void
  onLabels: (show: boolean) => void
  full?: boolean
}) {
  const [filter, setFilter] = useState<MapFilter>("all")
  const [place, setPlace] = useState<string>()
  const [mapStatus, setMapStatus] = useState<MapStatus>("loading")
  // The option whose pin was tapped: its card opens on the map itself.
  const [popupId, setPopupId] = useState<string>()
  const showLabels = state.mapLabels ?? touchOnly()
  const mapFailed = mapStatus === "failed"
  const panel = useRef<HTMLElement>(null)
  const reveal = (selector: string) =>
    requestAnimationFrame(() =>
      panel.current
        ?.querySelector(selector)
        ?.scrollIntoView({ block: "nearest" }),
    )
  const backToMap = () =>
    panel.current
      ?.querySelector(".map-canvas")
      ?.scrollIntoView({ block: "start" })
  const browsing = !gap
    ? state.acts.find((a) => a.id === selection.id && !a.done)
    : undefined
  const assignment = gap && state.assign[gap.key]
  const sequence =
    gap && assignment?.kind === "act"
      ? assignedSequence(state, gap, assignment)
      : undefined
  // With a plan in the gap, options are judged against the time it leaves free.
  const free = gap && sequence ? remainingWindow(state, gap)?.gap : undefined
  const optionGap = free ?? gap
  const plannedIds = new Set(planned.map((e) => e.a.id))
  const selected =
    sequence?.evaluations.find((e) => e.a.id === selection.id && !e.a.done) ??
    planned.find((e) => e.a.id === selection.id && !e.a.done) ??
    selectedEvaluation(state, optionGap, selection)
  const activities = (
    gap
      ? availableActivities(state, gap.key)
      : state.acts.filter((a) => !a.done)
  ).filter((a) => !plannedIds.has(a.id))
  const selectedPlanned = !!selected && plannedIds.has(selected.a.id)
  // Numbered options: everything that fits, ranked, filtered by category.
  const ranked =
    optionGap && !(sequence && !free)
      ? rank(activities, optionGap, state.prefs, filter === "rest")
      : { fits: [], no: [] }
  const options = ranked.fits
    .map((e) =>
      selected && e.a.id === selected.a.id ? selected : e,
    )
    .filter((e) => matchesFilter(e, filter))
  const routeEvaluations = sequence?.evaluations ?? (selected ? [selected] : [])
  const stops = routeEvaluations
    .map((e) => e.loc)
    .filter((loc, i, all) => i === 0 || loc !== all[i - 1])
  const legs = gap
    ? routeLegs(
        gap.prev.location,
        stops.filter((loc) => loc !== gap.prev.location || stops.length > 1),
        gap.next.location,
      )
    : []
  const activePlace = selection.location ?? place ?? browsing?.locations[0]
  const placeActivities = activities.filter(
    (a) => filter === "all" || categoryOf(a) === filter,
  )
  const atPlace = activities.filter(
    (a) =>
      (filter === "all" || categoryOf(a) === filter) &&
      (a.locations.includes(activePlace ?? "") ||
        a.flexibleLocation ||
        !a.locations.length),
  )
  const selectPlace = (location: string) => {
    setPopupId(undefined)
    setPlace(location)
    const a =
      placeActivities.find((a) => a.locations.includes(location)) ??
      placeActivities.find((a) => a.flexibleLocation || !a.locations.length)
    actions.onSelect(a?.id ?? "", location)
    reveal(".map-location-results")
  }
  const pinnedPlaces = new Set([
    gap?.prev.location,
    gap?.next.location,
    ...options.map((e) => e.loc),
    ...planned.map((e) => e.loc),
  ])
  const pins: MapPinSpec[] = [
    ...(gap
      ? [
          {
            id: "start",
            place: gap.prev.location,
            kind: "start" as const,
            label: `Start: ${gap.prev.title}, ${gap.prev.location}`,
          },
          {
            id: "next",
            place: gap.next.location,
            kind: "next" as const,
            label: `Next: ${gap.next.title}, ${gap.next.location}`,
          },
        ]
      : []),
    ...planned.map((e) => ({
      id: `planned:${e.a.id}`,
      place: e.loc,
      kind: "planned" as const,
      title: e.a.title,
      selected: selected?.a.id === e.a.id,
      label: `Planned: ${e.a.title} at ${e.loc}`,
    })),
    ...options.map((e, index) => {
      const Icon = activityIcon(e.a)
      return {
        id: `option:${e.a.id}`,
        place: e.loc,
        kind: "option" as const,
        number: index + 1,
        title: e.a.title,
        selected: selected?.a.id === e.a.id,
        icon: <Icon size={16} strokeWidth={1.9} aria-hidden="true" />,
        label: `Option ${index + 1}: ${e.a.title} at ${e.loc}, ${e.t1 + e.t2} min walking`,
      }
    }),
    ...LOC_NAMES.filter((name) => !pinnedPlaces.has(name)).map((name) => ({
      id: `place:${name}`,
      place: name,
      kind: "place" as const,
      selected: activePlace === name,
      label: `Explore ${name}`,
    })),
  ]
  const walking =
    sequence?.walking ??
    (selected ? selected.t1 + selected.t2 : (gap?.travel ?? 0))
  const extra = sequence?.extraTravel ?? selected?.extraTravel ?? 0
  const canPlan =
    !assignment ||
    (assignment.kind === "act" && !assignment.remainingChoice && !!free)
  const canAdd =
    selected &&
    selected.fit !== "none" &&
    canPlan &&
    activities.some((a) => a.id === selected.a.id) &&
    !!gap &&
    (gap.day > 0 || gap.end > state.now)
  const add = () => {
    if (!selected || !optionGap) return
    actions.onAssign(optionGap, [selected.a.id], selection.location, !!free)
  }
  const chooseOption = (e: Eval) => {
    setPopupId(undefined)
    setPlace(e.loc)
    actions.onSelect(e.a.id, e.loc)
  }
  const popup: MapPopup | undefined =
    selected && popupId === selected.a.id && options.includes(selected)
      ? {
          pinId: `option:${selected.a.id}`,
          label: `${selected.a.title} on the map`,
          onClose: () => setPopupId(undefined),
          content: (
            <>
              <div className="gw-pin-popup-heading">
                <b>{selected.a.title}</b>
                <Button
                  size="icon"
                  aria-label="Close map card"
                  onClick={() => setPopupId(undefined)}
                >
                  <X size={15} />
                </Button>
              </div>
              <div className="gw-pin-popup-row">
                <FitBadge fit={selected.fit} />
                {canPlan && (
                  <Button
                    variant="primary"
                    size="small"
                    disabled={!canAdd}
                    onClick={add}
                  >
                    Add to gap
                  </Button>
                )}
              </div>
            </>
          ),
        }
      : undefined
  return (
    <section
      ref={panel}
      className={`map-panel ${full ? "map-panel-full" : ""} ${
        mapFailed ? "is-map-failed" : ""
      }`}
      aria-label="Campus map and route"
    >
      {!full && (
        <header className="map-panel-heading">
          <h2>On campus</h2>
          <Button
            size="small"
            onClick={() =>
              actions.onMap(gap, selected?.a.id, selection.location)
            }
          >
            Open full map
            <ArrowRight size={14} />
          </Button>
        </header>
      )}
      <div className="map-filters" aria-label="Filter activity spots">
        {MAP_FILTERS.map(([key, label, Icon]) => (
          <Button
            key={key}
            size="small"
            className={`map-filter ${filter === key ? "is-active" : ""}`}
            aria-pressed={filter === key}
            onClick={() => {
              setFilter(key)
              if (key !== "all" && selected && categoryOf(selected.a) !== key)
                actions.onSelect("", activePlace)
            }}
          >
            <Icon size={14} />
            {label}
          </Button>
        ))}
        {!mapFailed && (
          <Button
            size="small"
            className={`map-filter map-label-toggle ${
              showLabels ? "is-active" : ""
            }`}
            aria-pressed={showLabels}
            onClick={() => onLabels(!showLabels)}
          >
            <Tag size={14} />
            Show labels
          </Button>
        )}
      </div>
      <div className="map-canvas">
        <CampusMapGL
          interactive
          fit={gap ? "content" : "campus"}
          legs={legs}
          pins={pins}
          padding={full ? 72 : 56}
          onStatusChange={setMapStatus}
          labels={showLabels ? "all" : "none"}
          popup={popup}
          onPin={(pin) => {
            if (pin.kind === "planned") {
              const e = planned.find((p) => `planned:${p.a.id}` === pin.id)
              if (e) chooseOption(e)
            } else if (pin.kind === "option") {
              const e = options.find((o) => `option:${o.a.id}` === pin.id)
              if (e) {
                chooseOption(e)
                setPopupId(e.a.id)
              }
            } else if (pin.kind === "place") selectPlace(pin.place)
          }}
        />
        {!mapFailed && (<div className="map-legend" aria-hidden="true">
          <span>
            <i className="gw-pin gw-pin--start gw-pin--legend">
              <LocateFixed size={10} />
            </i>
            Start
          </span>
          <span>
            <i className="gw-pin gw-pin--next gw-pin--legend">
              <Flag size={10} />
            </i>
            Next
          </span>
          <span>
            <i className="gw-pin gw-pin--option gw-pin--legend">1</i>
            Option
          </span>
          <span>
            <i className="map-legend-line" />
            Walk
          </span>
          <span>
            <i className="map-legend-line is-detour" />
            Detour
          </span>
        </div>)}
      </div>
      {mapFailed && gap && (
        <RouteText
          gap={gap}
          evaluations={routeEvaluations}
          startTitle={
            state.cs.find((c) => c.id === gap.prev.id)?.location ===
            gap.prev.location
              ? gap.prev.title
              : undefined
          }
        />
      )}
      {gap && (
        <div className="map-route-strip" aria-live="polite">
          <span>
            <Footprints size={15} />
            <b>{walking} min</b> total walk
          </span>
          <span>{gap.travel} min direct</span>
          <span>
            {!routeEvaluations.length ? (
              <b>Direct route</b>
            ) : extra <= 1 ? (
              <b>On your way</b>
            ) : (
              <>
                <b>+{extra} min</b> detour
              </>
            )}
          </span>
        </div>
      )}
      {planned.length > 0 && (
        <div className="map-option-list map-planned-list" aria-label="Planned in this gap">
          <div className="section-heading">
            <h2>Planned in this gap</h2>
          </div>
          <ul>
            {planned.map((e) => (
              <li key={e.a.id}>
                <Button
                  className={`map-planned ${
                    selected?.a.id === e.a.id ? "is-selected" : ""
                  }`}
                  aria-pressed={selected?.a.id === e.a.id}
                  onClick={() => chooseOption(e)}
                >
                  <span className="gw-pin gw-pin--planned gw-pin--inline">
                    <Check size={14} />
                  </span>
                  <span className="map-option-text">
                    <b>{e.a.title}</b>
                    <small>{e.loc}</small>
                  </span>
                  <span className="planned-label">
                    {e.a.done ? "Completed" : "Planned"}
                  </span>
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {gap && (
        <div className="map-option-list" aria-label="Options on the map">
          <div className="section-heading">
            <h2>Options that fit</h2>
            <span className="muted small">
              {options.length} {options.length === 1 ? "activity" : "activities"}
            </span>
          </div>
          {options.length ? (
            <ol>
              {options.map((e, index) => (
                <li key={e.a.id}>
                  <Button
                    className={`map-option ${
                      selected?.a.id === e.a.id ? "is-selected" : ""
                    }`}
                    aria-pressed={selected?.a.id === e.a.id}
                    onClick={() => chooseOption(e)}
                  >
                    <span className="gw-pin gw-pin--option gw-pin--inline">
                      {index + 1}
                    </span>
                    <span className="map-option-text">
                      <b>{e.a.title}</b>
                      <small>
                        {e.loc} · {e.t1 + e.t2} min walk ·{" "}
                        {detourLabel(e.extraTravel)}
                      </small>
                    </span>
                    <FitBadge fit={e.fit} />
                  </Button>
                </li>
              ))}
            </ol>
          ) : (
            <p className="muted small">
              {filter === "all"
                ? "Nothing on your list fits this gap. You can head straight to your next commitment."
                : "No activities in this category fit this gap. Try another filter."}
            </p>
          )}
        </div>
      )}
      {activePlace && (
        <div className="map-location-results">
          <h3>
            <MapPin size={15} />
            {activePlace}
          </h3>
          {atPlace.length ? (
            <div className="place-activity-options">
              {atPlace.map((a) => (
                <Button
                  key={a.id}
                  size="small"
                  className={selection.id === a.id ? "is-active" : ""}
                  aria-pressed={selection.id === a.id}
                  onClick={() => {
                    actions.onSelect(a.id, activePlace)
                    reveal(".map-selected-activity")
                  }}
                >
                  {a.title} · {a.duration} min
                </Button>
              ))}
            </div>
          ) : (
            <p className="muted small">
              No unfinished activities at this location.
            </p>
          )}
        </div>
      )}
      {selected && gap && (
        <div className="map-selected-activity" aria-live="polite">
          <div className="section-heading">
            <h3>{selected.a.title}</h3>
            {selectedPlanned ? (
              <span className="planned-label">Planned</span>
            ) : (
              <FitBadge fit={selected.fit} />
            )}
          </div>
          <p>
            {selected.a.duration} min · {selected.loc}{" "}
            <PriorityTag p={selected.a.priority} />
          </p>
          {selected.a.deadline != null && (
            <p className="small muted">
              Due {deadlineLabel(selected.a).toLowerCase()}
            </p>
          )}
          <p
            className={
              selected.fit === "none" ? "warning-text small" : "muted small"
            }
          >
            {selectedPlanned && selected.fit !== "none"
              ? "Already planned in this gap."
              : selected.reason}
          </p>
          <p className="small route-segments">
            {selected.t1} min to activity <span>→</span> {selected.t2} min to{" "}
            {gap.next.location}
          </p>
          <div className="button-row">
            <Button
              variant="secondary"
              size="small"
              onClick={() =>
                actions.onDetails(
                  selected.a.id,
                  selectedPlanned ? gap : optionGap,
                  selection.location,
                  !!free && !selectedPlanned,
                )
              }
            >
              View details
            </Button>
            {canPlan && !selectedPlanned && (
              <Button
                variant="primary"
                size="small"
                disabled={!canAdd}
                onClick={add}
              >
                Add to gap
              </Button>
            )}
            {selected.fit === "none" && (
              <Button
                size="small"
                onClick={() => actions.onFindTime(selected.a, gap.key)}
              >
                Find another time
                <ArrowRight size={13} />
              </Button>
            )}
            {full && (
              <Button
                className="map-back-canvas"
                size="small"
                onClick={backToMap}
              >
                Back to map
              </Button>
            )}
          </div>
        </div>
      )}
      {browsing && (
        <div className="map-selected-activity">
          <div className="section-heading">
            <h3>{browsing.title}</h3>
            <PriorityTag p={browsing.priority} />
          </div>
          <p>
            {browsing.duration} min · {activePlace ?? "Flexible location"}
          </p>
          <p className="muted small">{deadlineLabel(browsing)}</p>
          <p className="muted small">
            Choose an available gap to check walking time and fit.
          </p>
          <div className="button-row">
            <Button
              variant="secondary"
              size="small"
              onClick={() =>
                actions.onDetails(browsing.id, undefined, activePlace)
              }
            >
              View details
            </Button>
            <Button size="small" onClick={() => actions.onFindTime(browsing)}>
              Find a gap
              <ArrowRight size={13} />
            </Button>
            {full && (
              <Button
                className="map-back-canvas"
                size="small"
                onClick={backToMap}
              >
                Back to map
              </Button>
            )}
          </div>
        </div>
      )}
      {!selected && !browsing && !activePlace && (
        <p className="map-select-hint">
          {mapFailed
            ? "Choose a numbered option below."
            : "Select a numbered option or a building pin to see what’s available there."}
        </p>
      )}
      {!gap && (
        <p className="map-select-hint">
          <Button variant="secondary" size="small" onClick={onPlan}>
            Choose a gap in Plan
          </Button>
        </p>
      )}
    </section>
  )
}
