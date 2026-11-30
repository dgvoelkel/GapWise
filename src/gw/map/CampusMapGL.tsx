import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
} from "react"
import { createPortal } from "react-dom"
import { placeByName } from "../logic"
import { Button } from "../ui"
import { type LabelBox, arrangeLabels } from "./labels"
import { Check, Flag, LocateFixed, MapPin as MapPinIcon, RotateCcw } from "lucide-react"
import {
  Map as MapLibreMap,
  Marker,
  setWorkerUrl,
  type GeoJSONSource,
  type StyleSpecification,
} from "maplibre-gl"
// Vite bundles the map worker as its own file; maplibre is told where it lives.
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url"

setWorkerUrl(workerUrl)
import {
  type Bounds,
  type LngLat,
  CAMPUS_BOUNDS,
  MAX_BOUNDS,
  boundsOf,
  placeCoord,
  routeCoords,
} from "./geo"

/**
 * One real-map wrapper used in two modes (BUILD.md Phase 5):
 * the interactive Map tab, and small non-interactive tiles (Right Now strip,
 * activity route preview). Tiles come from OpenFreeMap; no key, no account.
 */
const STYLES = [
  "https://tiles.openfreemap.org/styles/liberty",
  "https://tiles.openfreemap.org/styles/positron",
  "https://tiles.openfreemap.org/styles/bright",
]
const ROUTE_SOURCE = "gw-route"

export type MapLeg = {
  from: string
  to: string
  /** Dashed: part of a detour away from the direct walk. */
  detour?: boolean
}
export type MapPin = {
  id: string
  place: string
  /** Accessible name. */
  label: string
  /** Activity title, for option and planned pins. */
  title?: string
  kind: "start" | "next" | "option" | "planned" | "place"
  number?: number
  selected?: boolean
  icon?: ReactNode
}
/** Which building names stay on the map; hovering or focusing a pin shows its own. */
export type MapLabels = "none" | "route" | "all"
export type MapPopup = {
  pinId: string
  label: string
  content: ReactNode
  onClose: () => void
}
export type MapStatus = "loading" | "ready" | "failed"
type Props = {
  interactive?: boolean
  /** What to frame on load / when the inputs change. */
  fit?: "campus" | "content"
  legs?: MapLeg[]
  pins?: MapPin[]
  /** Click on a pin (option or place). Omit for a non-interactive tile. */
  onPin?: (pin: MapPin) => void
  /** Tap anywhere on a non-interactive tile (e.g. open the full map). */
  onTap?: () => void
  tapLabel?: string
  className?: string
  /** Shown in place of the map when tiles can't load. */
  fallback?: ReactNode
  /** Padding used when framing content. */
  padding?: number
  onStatusChange?: (status: MapStatus) => void
  labels?: MapLabels
  /** A small card anchored to one pin. */
  popup?: MapPopup
}

const reducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches

const SPREAD = 38
/** Pins that share a building fan out sideways so none hides another. */
function pinOffset(pins: MapPin[], pin: MapPin): [number, number] {
  const group = pins.filter((p) => p.place === pin.place)
  const index = group.findIndex((p) => p.id === pin.id)
  return [
    group.length > 1 ? (index - (group.length - 1) / 2) * SPREAD : 0,
    group.length > 2 ? (index % 2 ? -14 : 0) : 0,
  ]
}
const shortName = (place: string) => placeByName(place)?.short || place
const tipText = (pin: MapPin) =>
  pin.kind === "start"
    ? `Start · ${pin.place}`
    : pin.kind === "next"
      ? `Next · ${pin.place}`
      : pin.kind === "option" && pin.title
        ? `${pin.number == null ? "" : `${pin.number}. `}${pin.title} · ${pin.place}`
        : pin.kind === "planned" && pin.title
          ? `Planned: ${pin.title} · ${pin.place}`
          : pin.place

function legsToGeoJSON(legs: MapLeg[]) {
  return {
    type: "FeatureCollection" as const,
    features: legs
      .map((leg) => ({
        type: "Feature" as const,
        properties: { detour: !!leg.detour },
        geometry: {
          type: "LineString" as const,
          coordinates: routeCoords(leg.from, leg.to),
        },
      }))
      .filter((f) => f.geometry.coordinates.length > 1),
  }
}

export default function CampusMapGL(props: Props) {
  // A retry remounts the whole map, so it starts again from the first style.
  const [attempt, setAttempt] = useState(0)
  return (
    <CampusMap
      key={attempt}
      {...props}
      onRetry={() => setAttempt((n) => n + 1)}
    />
  )
}

function CampusMap({
  interactive = false,
  fit = "content",
  legs = [],
  pins = [],
  onPin,
  onTap,
  tapLabel = "Open full map",
  className = "",
  fallback = "Map couldn’t load. Walking times still work.",
  padding,
  onStatusChange,
  labels = "none",
  popup,
  onRetry,
}: Props & { onRetry: () => void }) {
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<MapLibreMap | null>(null)
  const styleIndex = useRef(0)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [markerHosts, setMarkerHosts] = useState<Record<string, HTMLElement>>(
    {},
  )
  const markers = useRef<Record<string, Marker>>({})

  const status: MapStatus = failed ? "failed" : ready ? "ready" : "loading"
  const report = useRef(onStatusChange)
  report.current = onStatusChange
  useEffect(() => report.current?.(status), [status])

  // Mount once.
  useEffect(() => {
    const el = container.current
    if (!el) return
    let disposed = false
    let m: MapLibreMap
    try {
      m = new MapLibreMap({
        container: el,
        style: STYLES[0],
        bounds: CAMPUS_BOUNDS,
        fitBoundsOptions: { padding: 48 },
        maxBounds: MAX_BOUNDS,
        minZoom: 13.5,
        maxZoom: 19,
        interactive,
        attributionControl: { compact: !interactive },
        fadeDuration: 0,
        pitchWithRotate: false,
        dragRotate: false,
        touchPitch: false,
      })
    } catch (error) {
      // WebGL unavailable (very old browser, or a headless run without GPU).
      console.warn(`Map couldn't start (${STYLES[0]}):`, error)
      setFailed(true)
      return
    }
    m.getCanvas().setAttribute("aria-hidden", "true")
    m.getCanvas().tabIndex = -1
    m.on("error", (event) => {
      if (disposed) return
      const message = String(event?.error?.message ?? "")
      // Only a style that never loaded is fatal; a single missing tile or icon is not.
      if (m.isStyleLoaded()) return
      if (/sprite|glyph|image/i.test(message)) return
      styleIndex.current += 1
      if (styleIndex.current < STYLES.length) m.setStyle(STYLES[styleIndex.current])
      else {
        console.warn(
          `Map couldn't load (${STYLES[STYLES.length - 1]}): ${message}`,
        )
        setFailed(true)
      }
    })
    m.on("load", () => {
      if (disposed) return
      setReady(true)
    })
    if (!interactive) {
      m.getContainer().classList.add("is-static")
    }
    map.current = m
    return () => {
      disposed = true
      Object.values(markers.current).forEach((marker) => marker.remove())
      markers.current = {}
      m.remove()
      map.current = null
    }
  }, [interactive])

  // Route layers: (re)added whenever the style (re)loads or the legs change.
  const routeData = useMemo(() => legsToGeoJSON(legs), [legs])
  useEffect(() => {
    const m = map.current
    if (!m || !ready) return
    const apply = () => {
      if (!m.getStyle()) return
      const existing = m.getSource(ROUTE_SOURCE) as GeoJSONSource | undefined
      if (existing) {
        existing.setData(routeData)
        return
      }
      m.addSource(ROUTE_SOURCE, { type: "geojson", data: routeData })
      const teal = getComputedStyle(document.documentElement)
        .getPropertyValue("--gw-teal")
        .trim() || "#5f9e95"
      m.addLayer({
        id: `${ROUTE_SOURCE}-halo`,
        type: "line",
        source: ROUTE_SOURCE,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#ffffff", "line-width": 8, "line-opacity": 0.9 },
      })
      m.addLayer({
        id: `${ROUTE_SOURCE}-direct`,
        type: "line",
        source: ROUTE_SOURCE,
        filter: ["!=", ["get", "detour"], true],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": teal, "line-width": 4 },
      })
      m.addLayer({
        id: `${ROUTE_SOURCE}-detour`,
        type: "line",
        source: ROUTE_SOURCE,
        filter: ["==", ["get", "detour"], true],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": teal, "line-width": 4, "line-dasharray": [1.5, 2] },
      })
    }
    if (m.isStyleLoaded()) apply()
    m.on("style.load", apply)
    return () => {
      m.off("style.load", apply)
    }
  }, [routeData, ready])

  // HTML markers, rendered through portals so pins can use React and icons.
  const pinKey = pins.map((p) => `${p.id}:${p.place}`).join("|")
  useEffect(() => {
    const m = map.current
    if (!m) return
    const next: Record<string, HTMLElement> = {}
    const seen = new Set<string>()
    for (const pin of pins) {
      const coord = placeCoord(pin.place)
      if (!coord) continue
      seen.add(pin.id)
      const offset = pinOffset(pins, pin)
      let marker = markers.current[pin.id]
      if (!marker) {
        const host = document.createElement("div")
        host.className = "gw-marker-host"
        marker = new Marker({ element: host, anchor: "center", offset })
          .setLngLat(coord)
          .addTo(m)
        markers.current[pin.id] = marker
      } else {
        marker.setLngLat(coord).setOffset(offset)
      }
      next[pin.id] = marker.getElement()
    }
    for (const id of Object.keys(markers.current)) {
      if (!seen.has(id)) {
        markers.current[id].remove()
        delete markers.current[id]
      }
    }
    setMarkerHosts(next)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinKey, ready])

  // Framing.
  const contentKey = `${fit}|${pinKey}|${legs.map((l) => `${l.from}>${l.to}`).join("|")}`
  useEffect(() => {
    const m = map.current
    if (!m || !ready) return
    let bounds: Bounds | undefined = CAMPUS_BOUNDS
    if (fit === "content") {
      const points: LngLat[] = []
      for (const pin of pins) {
        const c = placeCoord(pin.place)
        if (c) points.push(c)
      }
      for (const leg of legs) points.push(...routeCoords(leg.from, leg.to))
      bounds = boundsOf(points) ?? CAMPUS_BOUNDS
    }
    const pad = padding ?? (interactive ? 48 : 28)
    m.fitBounds(bounds, {
      padding: interactive
        ? pad
        : { top: pad, bottom: pad, left: pad + 24, right: pad + 24 },
      maxZoom: fit === "content" ? 17.4 : 16.5,
      duration: reducedMotion() ? 0 : 450,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentKey, ready])

  // Building names that stay on the map.
  const labelLayer = useRef<HTMLDivElement>(null)
  const labelled =
    labels === "none"
      ? []
      : [
          ...new Set(
            pins
              .filter(
                (p) =>
                  labels === "all" || p.kind === "start" || p.kind === "next",
              )
              .map((p) => p.place),
          ),
        ].filter((place) => placeCoord(place))
  useLayoutEffect(() => {
    const m = map.current
    const layer = labelLayer.current
    if (!m || !layer || failed || !labelled.length) return
    const nodes = Array.from(layer.children) as HTMLElement[]
    let offsets: Record<string, { x: number; y: number }> = {}
    const paint = () => {
      for (const node of nodes) {
        const place = node.dataset.place!
        const p = m.project(placeCoord(place)!)
        const o = offsets[place] ?? { x: 0, y: 0 }
        node.style.transform = `translate(${Math.round(p.x + o.x)}px, ${Math.round(p.y + o.y)}px) translate(-50%, -50%)`
      }
    }
    const arrange = () => {
      const all = [...new Set(pins.map((p) => p.place))].filter(placeCoord)
      const boxes: LabelBox[] = all.map((place) => {
        const group = pins.filter((p) => p.place === place)
        const node = nodes.find((n) => n.dataset.place === place)
        const p = m.project(placeCoord(place)!)
        const small = group.every((g) => g.kind === "place")
        return {
          id: place,
          x: p.x,
          y: p.y - (group.length > 2 ? 7 : 0),
          halfW: (small ? 12 : 20) + ((group.length - 1) / 2) * SPREAD,
          halfH: (small ? 12 : 20) + (group.length > 2 ? 7 : 0),
          w: node?.offsetWidth ?? 0,
          h: node?.offsetHeight ?? 0,
        }
      })
      const box = layer.getBoundingClientRect()
      // The legend and attribution take the bottom edge of the full map.
      const height = box.height - (interactive ? 52 : 0)
      offsets = arrangeLabels(boxes, { width: box.width, height })
      for (const b of boxes) offsets[b.id].y += b.y - m.project(placeCoord(b.id)!).y
      paint()
    }
    arrange()
    m.on("move", paint)
    m.on("moveend", arrange)
    m.on("resize", arrange)
    return () => {
      m.off("move", paint)
      m.off("moveend", arrange)
      m.off("resize", arrange)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [labels, pinKey, ready, failed])

  // The hovered or focused pin's name, and the selected option's card.
  const [pointed, setPointed] = useState<string>()
  const tip = useRef<HTMLDivElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const pointedPin =
    pointed !== popup?.pinId ? pins.find((p) => p.id === pointed) : undefined
  const popupPin = popup && pins.find((p) => p.id === popup.pinId)
  useLayoutEffect(() => {
    const m = map.current
    if (!m || failed) return
    const anchor = (node: HTMLElement | null, pin?: MapPin) => {
      const coord = pin && placeCoord(pin.place)
      if (!node || !coord) return
      const p = m.project(coord)
      const [dx, dy] = pinOffset(pins, pin)
      const radius = pin.kind === "place" ? 14 : 24
      const half = node.offsetWidth / 2
      const width = m.getContainer().clientWidth
      const x = Math.max(half + 4, Math.min(width - half - 4, p.x + dx))
      const above = p.y + dy - radius - node.offsetHeight
      const y = above >= 4 ? above : p.y + dy + radius
      node.style.transform = `translate(${Math.round(x - half)}px, ${Math.round(y)}px)`
    }
    const update = () => {
      anchor(tip.current, pointedPin)
      anchor(card.current, popupPin)
    }
    update()
    m.on("move", update)
    m.on("resize", update)
    return () => {
      m.off("move", update)
      m.off("resize", update)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pointedPin?.id, popupPin?.id, pinKey, ready, failed])

  // Keep the canvas sized to its container.
  useEffect(() => {
    const el = container.current
    const m = map.current
    if (!el || !m) return
    const observer = new ResizeObserver(() => m.resize())
    observer.observe(el)
    return () => observer.disconnect()
  }, [ready])

  return (
    <div
      className={`campus-map-gl ${interactive ? "is-interactive" : "is-static"} ${
        failed ? "has-failed" : ""
      } ${className}`}
    >
      {!failed && <div ref={container} className="campus-map-gl-canvas" />}
      {failed && (
        <div className="campus-map-fallback" role="status">
          <MapPinIcon size={18} />
          <span>{fallback}</span>
          <Button variant="secondary" size="small" onClick={onRetry}>
            <RotateCcw size={14} />
            Retry map
          </Button>
        </div>
      )}
      {!failed && !ready && (
        <div className="campus-map-loading" aria-hidden="true">
          Loading map…
        </div>
      )}
      {onTap && !failed && (
        <button
          type="button"
          className="campus-map-tap"
          aria-label={tapLabel}
          onClick={onTap}
        />
      )}
      {pins.map((pin) => {
        const host = markerHosts[pin.id]
        if (!host) return null
        return createPortal(
          <Pin
            key={pin.id}
            pin={pin}
            onPin={onPin}
            focusable={interactive}
            onPoint={setPointed}
          />,
          host,
        )
      })}
      {!failed && labelled.length > 0 && (
        <div ref={labelLayer} className="gw-label-layer" aria-hidden="true">
          {labelled.map((place) => (
            <span key={place} className="gw-pin-label" data-place={place}>
              {shortName(place)}
            </span>
          ))}
        </div>
      )}
      {!failed && pointedPin && (
        <div ref={tip} className="gw-pin-tip" aria-hidden="true">
          {tipText(pointedPin)}
        </div>
      )}
      {!failed && popup && popupPin && (
        <div
          ref={card}
          className="gw-pin-popup"
          role="group"
          aria-label={popup.label}
          onKeyDown={(e) => {
            if (e.key === "Escape") popup.onClose()
          }}
        >
          {popup.content}
        </div>
      )}
    </div>
  )
}

function Pin({
  pin,
  onPin,
  focusable,
  onPoint,
}: {
  pin: MapPin
  onPin?: (pin: MapPin) => void
  focusable: boolean
  onPoint: (id: string | undefined) => void
}) {
  const point = {
    onPointerEnter: (e: PointerEvent) => {
      if (e.pointerType === "mouse") onPoint(pin.id)
    },
    onPointerLeave: () => onPoint(undefined),
    onFocus: (e: FocusEvent) => {
      if (e.target.matches(":focus-visible")) onPoint(pin.id)
    },
    onBlur: () => onPoint(undefined),
  }
  const className = `gw-pin gw-pin--${pin.kind} ${pin.selected ? "is-selected" : ""}`
  const content =
    pin.kind === "start" ? (
      <LocateFixed size={16} aria-hidden="true" />
    ) : pin.kind === "next" ? (
      <Flag size={15} aria-hidden="true" />
    ) : pin.kind === "option" ? (
      pin.icon ?? pin.number
    ) : pin.kind === "planned" ? (
      <Check size={17} aria-hidden="true" />
    ) : (
      <MapPinIcon size={13} aria-hidden="true" />
    )
  if (onPin && pin.kind !== "start" && pin.kind !== "next")
    return (
      <button
        type="button"
        className={className}
        aria-label={pin.label}
        aria-pressed={pin.selected}
        {...point}
        onClick={() => onPin(pin)}
      >
        {content}
        {pin.kind === "option" && pin.number != null && pin.icon && (
          <span className="gw-pin-number">{pin.number}</span>
        )}
      </button>
    )
  return (
    <span
      className={className}
      role="img"
      aria-label={pin.label}
      tabIndex={focusable ? 0 : undefined}
      {...point}
    >
      {content}
      {pin.kind === "option" && pin.number != null && pin.icon && (
        <span className="gw-pin-number">{pin.number}</span>
      )}
    </span>
  )
}

/** Legs for "from → (activity stops) → next", with detour legs marked. */
export function routeLegs(
  from: string,
  stops: string[],
  next: string,
): MapLeg[] {
  const path = [from, ...stops, next]
  const legs: MapLeg[] = []
  if (stops.length) {
    for (let i = 0; i < path.length - 1; i++)
      legs.push({ from: path[i], to: path[i + 1], detour: true })
  }
  legs.push({ from, to: next })
  return legs
}

export type { StyleSpecification }
