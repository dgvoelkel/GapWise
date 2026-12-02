import { useEffect, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  Clock3,
  Compass,
  Leaf,
  ListTodo,
  Map as MapIcon,
  Settings as SettingsIcon,
} from "lucide-react"
import {
  type Activity,
  type Commitment,
  type Gap,
  type Prefs,
  DATE_LABELS,
  DAYS,
  allGaps,
  atLocation,
  commitmentError,
  dur,
  evaluateSequence,
  fmt,
  futureGap,
  gapAtTime,
  rank,
} from "./gw/logic"
import {
  type Assignment,
  type State,
  assignedSequence,
  assignmentIds,
  assignmentIssues,
  availableActivities,
  emptyState,
  hasChanges,
  loadState,
  personaState,
  reconcileSchedule,
  startingState,
} from "./gw/state"
import { type PersonaId, type Tab, PERSONAS, isPersonaId } from "./gw/personas"
import PersonaPicker from "./gw/PersonaPicker"
import HelpSheet from "./gw/HelpSheet"
import CampusToday from "./gw/CampusToday"
import PlanAhead from "./gw/PlanAhead"
import MapExplorer from "./gw/MapExplorer"
import Activities from "./gw/Activities"
import Settings from "./gw/Settings"
import ActivityDetails from "./gw/ActivityDetails"
import {
  ActivityForm,
  CommitmentForm,
  SetupForm,
  Field,
  commitmentInstances,
  toMin,
  toStr,
} from "./gw/Forms"
import Toast, { type Notice } from "./gw/Toast"
import { Confirmation, EmptyState, FitBadge, Sheet } from "./gw/components"
import { type GapActions } from "./gw/GapWorkspace"
import { type Selection } from "./gw/MapPanel"
import { detourLabel } from "./gw/copy"
import { Button, RangeInput } from "./gw/ui"
import {
  appendToGap,
  gapFigures,
  remainingState,
  remainingWindow,
  removeFromGap,
  scheduledActivityGap,
} from "./gw/plan-time"

type Detail = {
  kind: "details"
  id: string
  gapKey?: string
  location?: string
  remainingStart?: number
}
type Modal = Detail | {
  kind: "activity"
  activity?: Activity
  returnTo?: Detail
} | {
  kind: "commitment"
  commitment?: Commitment
  day: number
} | {
  kind: "find"
  ids: string[]
  exclude?: string
  locations?: Record<string, string>
} | {
  kind: "delete"
  id: string
  returnTo?: Modal
} | {
  kind: "setup" | "clock" | "reset" | "switch" | "picker" | "help"
}
type MapReturn = {
  tab: Tab
  detail: boolean
}
type HistoryEntry = {
  before: State
  /** Describes the state Undo brings back. */
  undoLabel: string
}
const TABS: Tab[] = ["today", "plan", "map", "acts", "settings"]
/**
 * Deep links, read once on load (BUILD.md 4.3):
 * ?persona=stella&t=11:00&tab=today|plan|map|acts|settings&day=0&gap=<key>&sheet=why:<activityId>
 */
function readDeepLink() {
  const params = new URLSearchParams(window.location.search)
  const persona = params.get("persona")
  const t = params.get("t")
  const time = t && /^\d{1,2}:\d{2}$/.test(t) ? toMin(t) : undefined
  const tab = params.get("tab") as Tab | null
  const day = Number(params.get("day"))
  const sheet = params.get("sheet")
  return {
    persona: isPersonaId(persona) ? persona : undefined,
    time: time != null && time >= 0 && time < 1440 ? time : undefined,
    tab: tab && TABS.includes(tab) ? tab : undefined,
    day: Number.isInteger(day) && day >= 0 && day < 7 ? day : undefined,
    gap: params.get("gap") ?? undefined,
    why: sheet?.startsWith("why:") ? sheet.slice(4) : undefined,
  }
}
const LINK = readDeepLink()
function initialState(): State {
  if (!LINK.persona) return loadState()
  const s = personaState(LINK.persona)
  return LINK.time != null ? { ...s, now: LINK.time } : s
}
const NAV = [
  ["today", "Right Now", Compass],
  ["plan", "Plan", CalendarDays],
  ["map", "Map", MapIcon],
  ["acts", "Activities", ListTodo],
  ["settings", "Settings", SettingsIcon],
] as const

/** "Print assignment + Coffee" for a planned gap, else "". */
const planTitles = (s: State, a: Assignment) =>
  assignmentIds(a)
    .map((id) => s.acts.find((x) => x.id === id)?.title ?? "Activity")
    .join(" + ")
function currentGap(s: State) {
  const gaps = allGaps(s.cs, s.prefs).filter(
    (g) => g.day === 0 && futureGap(g, s.now),
  )
  return gaps.find((g) => g.start <= s.now && g.end > s.now) ?? gaps[0]
}
/** The first recommendation for the current gap, or the planned activity there. */
function initialSelection(s: State): Selection {
  const current = currentGap(s)
  if (!current) return { id: "" }
  const choice = s.assign[current.key]
  if (choice) return { id: assignmentIds(choice)[0] ?? "" }
  const first = rank(
    availableActivities(s, current.key),
    gapAtTime(current, s.now),
    s.prefs,
  ).fits[0]
  return { id: first?.a.id ?? "" }
}

export default function App() {
  const [state, setState] = useState<State>(initialState)
  const [tab, setTab] = useState<Tab>(LINK.tab ?? "today")
  const [planDay, setPlanDay] = useState(LINK.day ?? 0)
  const [planKey, setPlanKey] = useState<string | undefined>(LINK.gap)
  const [mapKey, setMapKey] = useState<string | undefined>(LINK.gap)
  const [mapRemainingStart, setMapRemainingStart] = useState<number>()
  const [selection, setSelection] = useState<Selection>(() =>
    initialSelection(state),
  )
  const [mapReturn, setMapReturn] = useState<MapReturn>()
  const [modal, setModal] = useState<Modal | null>(() => {
    if (!LINK.why || !state.acts.some((a) => a.id === LINK.why)) return null
    const current = currentGap(state)
    return { kind: "details", id: LINK.why, gapKey: current?.key }
  })
  // After choosing a student (or an empty schedule), the buffer step still runs.
  const [pendingSetup, setPendingSetup] = useState(false)
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [notice, setNotice] = useState<Notice | null>(null)
  const [storageWarning, setStorageWarning] = useState(false)
  const page = useRef<HTMLDivElement>(null)
  useEffect(() => {
    document.title = "GapWise — Make the space between count."
  }, [])
  useEffect(() => {
    try {
      sessionStorage.setItem("gw", JSON.stringify(state))
      setStorageWarning(false)
    } catch {
      setStorageWarning(true)
    }
  }, [state])
  useEffect(() => {
    const heading = page.current?.querySelector("h1")
    if (heading) {
      heading.tabIndex = -1
      heading.focus({ preventScroll: true })
    }
    page.current?.scrollTo(0, 0)
  }, [tab])
  const gaps = useMemo(
    () => allGaps(state.cs, state.prefs),
    [state.cs, state.prefs],
  )
  const effective = (g: Gap) => (g.day === 0 ? gapAtTime(g, state.now) : g)
  const today = gaps.filter((g) => g.day === 0 && futureGap(g, state.now))
  const rightBase =
    today.find((g) => g.start <= state.now && g.end > state.now) ?? today[0]
  const rightGap = rightBase && effective(rightBase)
  const dayGaps = gaps.filter((g) => g.day === planDay)
  const planBase =
    dayGaps.find((g) => g.key === planKey) ??
    dayGaps.find((g) => futureGap(g, state.now)) ??
    dayGaps[0]
  const planGap = planBase && effective(planBase)
  const mapBase =
    gaps.find((g) => g.key === mapKey && futureGap(g, state.now)) ??
    rightBase ??
    gaps.find((g) => futureGap(g, state.now))
  const mapWindow =
    mapBase && mapRemainingStart != null
      ? remainingWindow(state, mapBase, mapRemainingStart)
      : undefined
  const mapChoice = mapBase && state.assign[mapBase.key]
  const mapPlanned =
    mapBase && mapChoice?.kind === "act"
      ? assignedSequence(state, mapBase, mapChoice).evaluations
      : []
  const mapGap = mapWindow?.gap ?? (mapBase && effective(mapBase))
  const contextGap =
    tab === "plan" ? planGap : tab === "map" ? mapGap : rightGap
  const issues = useMemo(() => assignmentIssues(state), [state])

  const succeed = (text: string) => setNotice({ text, tone: "success" })
  const fail = (text: string) => setNotice({ text, tone: "error" })
  const change = (next: State, label: string, undoLabel: string) => {
    setHistory((h) => [...h.slice(-24), { before: state, undoLabel }])
    // A view choice, not part of the schedule: it outlives resets and undo.
    setState({ ...next, mapLabels: state.mapLabels })
    succeed(label)
  }
  const titleOf = (id: string) =>
    state.acts.find((a) => a.id === id)?.title ?? "Activity"
  const titlesOf = (ids: string[]) => ids.map(titleOf).join(" + ")
  const areOrIs = (ids: string[]) => (ids.length > 1 ? "are" : "is")
  const gapName = (g?: Gap) =>
    g
      ? `${DAYS[g.day].toLowerCase()}’s ${fmt(effective(g).start)} gap`
      : "its gap"
  /** What a gap goes back to when a choice made over it is undone. */
  const restoredChoice = (key: string) => {
    const choice = state.assign[key]
    const name = gapName(gaps.find((g) => g.key === key))
    if (choice?.kind === "act") {
      const ids = assignmentIds(choice)
      return `${titlesOf(ids)} ${areOrIs(ids)} back in ${name}.`
    }
    const Name = name[0].toUpperCase() + name.slice(1)
    return choice?.kind === "open"
      ? `${Name} is kept open again.`
      : choice?.kind === "skip"
        ? `${Name} is skipped for now again.`
        : `${Name} is undecided again.`
  }
  const undo = () => {
    const last = history[history.length - 1]
    if (!last) return
    setState({ ...last.before, mapLabels: state.mapLabels })
    setHistory((h) => h.slice(0, -1))
    succeed(last.undoLabel)
  }
  const pickGap = (g: Gap) => {
    if (tab === "map") {
      setMapKey(g.key)
      setMapRemainingStart(undefined)
    } else {
      setPlanDay(g.day)
      setPlanKey(g.key)
    }
  }
  const exploreGap = (g: Gap, activity?: Activity) => {
    setPlanDay(g.day)
    setPlanKey(g.key)
    setMapKey(g.key)
    if (activity) setSelection({ id: activity.id })
    setModal(null)
    setTab("plan")
  }
  const openCommitment = (id: string) => {
    const commitment = state.cs.find((c) => c.id === id)
    if (commitment)
      setModal({ kind: "commitment", commitment, day: commitment.day })
  }
  const openFindTime = (a: Activity, exclude?: string) => {
    const booking = Object.entries(state.assign).find(([, value]) =>
      assignmentIds(value).includes(a.id),
    )
    const location = selection.id === a.id ? selection.location : undefined
    setSelection({ id: a.id, location })
    setModal({
      kind: "find",
      ids: booking ? assignmentIds(booking[1]) : [a.id],
      exclude: booking?.[0] ?? exclude,
      locations: location ? { [a.id]: location } : undefined,
    })
  }
  const assign = (
    requested: Gap,
    ids: string[],
    location?: string,
    remaining = false,
  ) => {
    const original = gaps.find((g) => g.key === requested.key)
    if (!original || !futureGap(original, state.now)) {
      fail("This gap is no longer available. Choose an upcoming gap.")
      return
    }
    if (remaining) {
      const result = appendToGap(state, requested, ids, location)
      if ("error" in result) {
        fail(result.error)
        setModal({
          kind: "details",
          id: ids[0],
          gapKey: original.key,
          location,
          remainingStart: requested.start,
        })
        return
      }
      change(
        {
          ...state,
          assign: { ...state.assign, [original.key]: result.assignment },
        },
        `${ids.map((id) => state.acts.find((a) => a.id === id)?.title).join(" + ")} added to the time still available. Your earlier plan has been kept.`,
        `${titlesOf(ids)} removed from ${gapName(original)}. Your earlier plan has been kept.`,
      )
      setSelection({ id: ids[0], location })
      setModal(null)
      setMapRemainingStart(undefined)
      if (tab === "map") {
        setPlanDay(original.day)
        setPlanKey(original.key)
        setMapReturn(undefined)
        setTab("plan")
      }
      return
    }
    const g = effective(original)
    const available = availableActivities(state, g.key, true)
    const activities = ids
      .map((id) => available.find((a) => a.id === id))
      .filter((a): a is Activity => !!a)
    if (
      state.assign[g.key] ||
      activities.length !== ids.length ||
      !ids.length ||
      new Set(ids).size !== ids.length
    ) {
      fail(
        "This activity or gap is already planned. Change the existing plan first.",
      )
      return
    }
    const chosen = activities.map((a) =>
      atLocation(a, ids.length === 1 ? location : undefined),
    )
    const seq = evaluateSequence(chosen, g, state.prefs)
    if (seq.fit === "none") {
      fail(seq.reason)
      setModal({ kind: "details", id: ids[0], gapKey: g.key, location })
      return
    }
    const title = activities.map((a) => a.title).join(" + ")
    change(
      {
        ...state,
        assign: {
          ...state.assign,
          [g.key]: {
            kind: "act",
            id: ids[0],
            ids,
            title,
            startAt: g.start,
            day: g.day,
            start: g.start,
            end: g.end,
            locations: location
              ? { [ids[0]]: seq.evaluations[0].loc }
              : undefined,
          },
        },
      },
      `${title} added to ${gapName(g)}.`,
      `${title} removed from ${gapName(g)}.`,
    )
    setSelection({ id: ids[0], location })
    setModal(null)
  }
  const clearAssignment = (key: string) => {
    const choice = state.assign[key]
    const ids = choice?.kind === "act" ? assignmentIds(choice) : []
    const next = { ...state.assign }
    delete next[key]
    change(
      { ...state, assign: next,
        acts: state.acts.map((a) => (ids.includes(a.id) ? { ...a, done: false } : a)) },
      "Gap choice removed. You can decide again.",
      restoredChoice(key),
    )
  }
  const choose = (g: Gap, kind: "open" | "skip") => {
    if (!gaps.some((x) => x.key === g.key) || !futureGap(g, state.now)) return
    change(
      { ...state, assign: { ...state.assign, [g.key]: { kind } } },
      kind === "open"
        ? "Gap kept open. This time is yours."
        : "Skipped for now.",
      restoredChoice(g.key),
    )
    setSelection({ id: "" })
    setModal(null)
  }
  const complete = (ids: string[], done = true) => {
    change(
      {
        ...state,
        acts: state.acts.map((a) => (ids.includes(a.id) ? { ...a, done } : a)),
      },
      done
        ? ids.length > 1
          ? ids.length === 2
            ? "Both activities marked completed."
            : "All activities marked completed."
          : "Activity marked completed."
        : "Activity marked unfinished.",
      `${titlesOf(ids)} ${areOrIs(ids)} ${done ? "unfinished" : "completed"} again.`,
    )
  }
  const actions: GapActions = {
    onSelect: (id, location) => setSelection({ id, location }),
    onDetails: (id, g, location, remaining) => {
      setSelection({ id, location })
      setModal({
        kind: "details",
        id,
        gapKey: g?.key,
        location,
        remainingStart: remaining ? g?.start : undefined,
      })
    },
    onMap: (g, id, location, remaining) => {
      setMapKey(g?.key)
      setMapRemainingStart(remaining ? g?.start : undefined)
      if (id) setSelection({ id, location })
      setMapReturn({ tab, detail: modal?.kind === "details" })
      setNotice(null)
      setModal(null)
      setTab("map")
    },
    onAssign: assign,
    onChoice: choose,
    onClear: clearAssignment,
    onDone: complete,
    onDismiss: (g, id) => {
      change(
        {
          ...state,
          dismissed: {
            ...state.dismissed,
            [g.key]: [...(state.dismissed[g.key] ?? []), id],
          },
        },
        "Activity dismissed for this gap.",
        `${titleOf(id)} is back in suggestions.`,
      )
      if (selection.id === id) {
        const next = rank(
          availableActivities(state, g.key).filter((a) => a.id !== id),
          g,
          state.prefs,
        ).fits[0]
        setSelection({ id: next?.a.id ?? "" })
      }
    },
    onRestore: (g) =>
      change(
        { ...state, dismissed: { ...state.dismissed, [g.key]: [] } },
        "Dismissed activities restored.",
        `${titlesOf(state.dismissed[g.key] ?? [])} ${areOrIs(state.dismissed[g.key] ?? [])} dismissed for this gap again.`,
      ),
    onFindTime: openFindTime,
    onRemove: (requested, id) => {
      const g = gaps.find((g) => g.key === requested.key)
      if (!g) return
      const choice = removeFromGap(state, g, id)
      const assign = { ...state.assign }
      if (choice) assign[g.key] = choice
      else delete assign[g.key]
      change(
        { ...state, assign },
        "Activity removed from this gap. Its time is free again.",
        `${titleOf(id)} is back in ${gapName(g)}.`,
      )
      if (selection.id === id) setSelection({ id: "" })
    },
    onRemainingChoice: (g, kind) => {
      const choice = state.assign[g.key]
      if (choice?.kind !== "act") return
      change(
        {
          ...state,
          assign: {
            ...state.assign,
            [g.key]: { ...choice, remainingChoice: kind },
          },
        },
        kind === "open"
          ? "Remaining time kept open. Your scheduled activities are unchanged."
          : kind === "skip"
            ? "Remaining time left for later. Your scheduled activities are unchanged."
            : "Remaining time is free to plan again.",
        choice.remainingChoice === "open"
          ? "Remaining time is kept open again."
          : choice.remainingChoice === "skip"
            ? "Remaining time is left for later again."
            : "Remaining time is free to plan again.",
      )
    },
  }
  const changeSchedule = (
    cs: Commitment[],
    commitment: Commitment,
    undoLabel: string,
  ) => {
    const next = reconcileSchedule(state, cs)
    const nextGaps = allGaps(next.cs, next.prefs)
    const affected = gaps.filter(
      (g) =>
        g.day === commitment.day &&
        (g.prev.id === commitment.id || g.next.id === commitment.id),
    )
    const before =
      affected.find(
        (g) =>
          futureGap(g, state.now) &&
          effective(g).usable !== nextGaps.find((a) => a.key === g.key)?.usable,
      ) ??
      affected.find((g) => g.prev.id === commitment.id) ??
      affected[0]
    const after = nextGaps.find((g) => g.key === before?.key)
    const beforeUsable = before && effective(before).usable
    const afterUsable = after && effective(after).usable
    const changed = next.cs.find((c) => c.id === commitment.id)
    // A canceled commitment merges its neighbours into one longer gap.
    const merged =
      changed?.canceled &&
      nextGaps.find(
        (g) =>
          g.day === changed.day &&
          g.start <= changed.start &&
          g.end >= changed.end &&
          futureGap(g, state.now),
      )
    const mergedNow = merged ? effective(merged) : undefined
    // A planned activity uses part of the gap: say what it leaves, too.
    const planNote = (g?: Gap) => {
      const choice = g && next.assign[g.key]
      if (!g || choice?.kind !== "act") return ""
      // Fixed when a planned activity no longer fits
      if (assignedSequence(next, g, choice).fit === "none")
        return ` ${planTitles(next, choice)} no longer fits before ${g.next.title}. Open Right Now to find another time.`
      const walk = assignmentIds(choice).length > 1 ? "their walks" : "its walk"
      return ` After ${planTitles(next, choice)} and ${walk}, ${gapFigures(next, g).stillAvailable} are still available.`
    }
    change(
      next,
      `Your schedule changed. ${
        merged && mergedNow
          ? `${commitment.title} is canceled, so your ${fmt(merged.start)}–${fmt(merged.end)} gap is now ${dur(merged.total)} long with ${mergedNow.usable} usable minutes before ${merged.next.title}.${planNote(merged)}`
          : beforeUsable != null &&
              afterUsable != null &&
              beforeUsable !== afterUsable
            ? `Usable time changed from ${beforeUsable} to ${afterUsable} minutes before ${after!.next.title}.${planNote(after)}`
            : `${commitment.title} ${state.cs.some((x) => x.id === commitment.id) ? "updated" : "added"}. Available gaps have been recalculated.`      }`,
      undoLabel,
    )
    setModal(null)
  }
  const saveCommitment = (c: Commitment) => {
    const exists = state.cs.some((x) => x.id === c.id)
    const instances = exists ? [c] : commitmentInstances(c)
    let cs = state.cs.filter((x) => x.id !== c.id)
    for (const item of instances) {
      const error = commitmentError(item, cs)
      if (error) return `${DAYS[item.day]}: ${error}`
      cs = [...cs, item]
    }
    changeSchedule(
      cs,
      c,
      exists
        ? `${c.title} is back to how it was.`
        : `${c.title} is no longer on your calendar.`,
    )
    return undefined
  }
  const toggleCancel = (c: Commitment) => {
    const next = { ...c, canceled: !c.canceled }
    const error = commitmentError(next, state.cs)
    if (error) return error
    changeSchedule(
      state.cs.map((x) => (x.id === c.id ? next : x)),
      c,
      c.canceled
        ? `${c.title} is canceled again.`
        : `${c.title} is back on your calendar.`,
    )
    return undefined
  }
  const saveActivity = (a: Activity) => {
    const editing = state.acts.some((x) => x.id === a.id)
    change(
      {
        ...state,
        acts: editing
          ? state.acts.map((x) => (x.id === a.id ? a : x))
          : [...state.acts, a],
      },
      `${a.title} saved. Recommendations updated.`,
      editing
        ? `${a.title} is back to how it was.`
        : `${a.title} is no longer on your list.`,
    )
    setSelection({ id: a.id })
    setModal(
      modal?.kind === "activity" && modal.returnTo
        ? { ...modal.returnTo, location: undefined }
        : null,
    )
  }
  const deleteActivity = (id: string) => {
    const acts = state.acts.filter((a) => a.id !== id),
      assignments = { ...state.assign }
    for (const [key, a] of Object.entries(assignments)) {
      if (a.kind !== "act" || !assignmentIds(a).includes(id)) continue
      const gap = gaps.find((g) => g.key === key)
      if (gap) {
        const choice = removeFromGap(state, gap, id)
        if (choice) assignments[key] = choice
        else delete assignments[key]
        continue
      }
      const ids = assignmentIds(a).filter((x) => x !== id)
      if (!ids.length) delete assignments[key]
      else
        assignments[key] = {
          ...a,
          id: ids[0],
          ids,
          title: ids
            .map((id) => acts.find((a) => a.id === id)?.title ?? "")
            .join(" + "),
        }
    }
    change(
      { ...state, acts, assign: assignments },
      "Activity deleted. Any remaining activities in its plan have been kept.",
      `${titleOf(id)} is back on your list, along with any plans.`,
    )
    setModal(null)
  }
  const navigate = (next: Tab) => {
    if (next === "map") {
      setMapKey(contextGap?.key)
      setMapRemainingStart(undefined)
      setMapReturn(undefined)
    }
    setNotice(null)
    setModal(null)
    setTab(next)
  }
  const returnFromMap = () => {
    if (!mapReturn) return
    setNotice(null)
    let nextTab = mapReturn.tab
    if (
      mapGap &&
      (nextTab === "plan" ||
        (nextTab === "today" && mapGap.key !== rightBase?.key))
    ) {
      setPlanDay(mapGap.day)
      setPlanKey(mapGap.key)
      nextTab = "plan"
    }
    setTab(nextTab)
    if (mapReturn.detail && selection.id)
      setModal({
        kind: "details",
        id: selection.id,
        gapKey: mapGap?.key,
        location: selection.location,
        remainingStart: mapWindow?.gap.start,
      })
    setMapReturn(undefined)
  }
  const findModal = modal?.kind === "find" ? modal : undefined
  const moving =
    findModal?.exclude && state.assign[findModal.exclude]?.kind === "act"
      ? state.assign[findModal.exclude]
      : undefined
  const findingActivities =
    findModal?.ids
      .map((id) => state.acts.find((a) => a.id === id))
      .filter((a): a is Activity => !!a) ?? []
  const findingChoices = gaps
    .filter(
      (g) =>
        futureGap(g, state.now) &&
        g.key !== findModal?.exclude &&
        !state.assign[g.key],
    )
    .map(effective)
    .map((g) => ({
      g,
      sequence: evaluateSequence(
        findingActivities.map((a) =>
          atLocation(
            a,
            moving?.kind === "act"
              ? moving.locations?.[a.id]
              : findModal?.locations?.[a.id],
          ),
        ),
        g,
        state.prefs,
      ),
    }))
    .filter((x) => x.sequence.fit !== "none" && findingActivities.length > 0)
  const useFoundGap = (g: Gap) => {
    if (!findModal) return
    if (moving?.kind === "act" && findModal.exclude) {
      const next = { ...state.assign }
      delete next[findModal.exclude]
      next[g.key] = {
        ...moving,
        startAt: g.start,
        notBefore: undefined,
        day: g.day,
        start: g.start,
        end: g.end,
      }
      change(
        { ...state, assign: next },
        `${findingActivities.map((a) => a.title).join(" + ")} moved to ${DAYS[g.day].toLowerCase()} at ${fmt(g.start)}.`,
        `${findingActivities.map((a) => a.title).join(" + ")} moved back to ${gapName(gaps.find((x) => x.key === findModal.exclude))}.`,
      )
    }
    exploreGap(g, findingActivities[0])
    const location = findModal.locations?.[findingActivities[0]?.id]
    if (location) setSelection({ id: findingActivities[0].id, location })
  }
  const detailActivity =
    modal?.kind === "details"
      ? state.acts.find((a) => a.id === modal.id)
      : undefined
  const detailBase =
    modal?.kind === "details"
      ? gaps.find((g) => g.key === modal.gapKey)
      : undefined
  const detailChoice = detailBase && state.assign[detailBase.key]
  const detailWindow =
    detailBase && modal?.kind === "details" && modal.remainingStart != null
      ? remainingWindow(state, detailBase, modal.remainingStart)
      : undefined
  const detailGap =
    detailWindow?.gap ??
    (detailBase &&
      (detailChoice?.kind === "act"
        ? scheduledActivityGap(state, detailBase, detailActivity?.id ?? "")
        : effective(detailBase)))
  const detailActions: GapActions = detailWindow
    ? {
        ...actions,
        onAssign: (g, ids, location) => assign(g, ids, location, true),
        onMap: (g, id, location) => actions.onMap(g, id, location, true),
      }
    : actions
  const mapActions: GapActions = mapWindow
    ? {
        ...actions,
        onAssign: (g, ids, location) => assign(g, ids, location, true),
        onDetails: (id, g, location) =>
          actions.onDetails(id, g, location, true),
        onMap: (g, id, location) => actions.onMap(g, id, location, true),
      }
    : actions
  const changePrefs = (prefs: Prefs) =>
    change(
      { ...state, prefs },
      "Preferences saved. Walking, usable time, and activity fits updated.",
      "Your earlier preferences are back.",
    )
  const changeTime = (now: number) => {
    change(
      { ...state, now },
      `Planning time updated to ${fmt(now)}.`,
      `Planning time is back to ${fmt(state.now)}.`,
    )
  }
  const startAs = (id: PersonaId | "empty", firstRun: boolean) => {
    const next = id === "empty" ? emptyState() : personaState(id)
    const label =
      id === "empty"
        ? "Starting with an empty schedule."
        : `Now exploring as ${PERSONAS[id].name}.`
    if (firstRun) {
      setState({ ...next, onboarded: false })
      setPendingSetup(true)
    } else {
      change(
        next,
        label,
        state.persona
          ? `Back to ${PERSONAS[state.persona].name}’s schedule.`
          : "Back to your own schedule.",
      )
    }
    setTab("today")
    setPlanDay(0)
    setPlanKey(undefined)
    setMapKey(undefined)
    setSelection(initialSelection(next))
    setModal(null)
  }
  const openSwitch = () =>
    setModal({ kind: hasChanges(state) ? "switch" : "picker" })
  const addCommitment = (day = planDay) => setModal({ kind: "commitment", day })
  const pageToPlan = () => {
    setNotice(null)
    if (contextGap) exploreGap(contextGap)
    else {
      setPlanDay(0)
      setTab("plan")
    }
  }

  return (
    <div className="gapwise-app">
      <div
        className="app-shell"
        inert={!!modal || !state.onboarded}
        hidden={!state.onboarded && !pendingSetup}
      >
        <header className="app-header">
          <Button
            className="app-brand"
            aria-label="GapWise home"
            onClick={() => navigate("today")}
          >
            <span className="brand-symbol">
              <svg
                viewBox="0 0 28 28"
                width="24"
                height="24"
                aria-hidden="true"
              >
                <path
                  d="M7 5v13a7 7 0 0 0 14 0V5M7 11h14"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.3"
                  strokeLinecap="round"
                />
              </svg>
            </span>
            <span className="brand-wordmark">GapWise</span>
            <span className="brand-tagline">Make the space between count.</span>
          </Button>
          <nav className="app-navigation" aria-label="Main navigation">
            {NAV.map(([key, label, Icon]) => (
              <Button
                className={`app-nav-item ${tab === key ? "is-active" : ""}`}
                key={key}
                aria-current={tab === key ? "page" : undefined}
                onClick={() => navigate(key)}
              >
                <Icon size={17} strokeWidth={1.7} />
                <span>{label}</span>
              </Button>
            ))}
          </nav>
          <div className="header-right">
            <Button
              className="header-clock"
              onClick={() => setModal({ kind: "clock" })}
              aria-label={`Planning clock, ${fmt(state.now)} ${DATE_LABELS[0]}`}
            >
              <Clock3 size={16} />
              <span>
                {fmt(state.now)} <small>{DATE_LABELS[0]}</small>
              </span>
            </Button>
            <Button
              className="header-help"
              aria-label="Help for this tab"
              title="What is this tab for?"
              onClick={() => setModal({ kind: "help" })}
            >
              ?
            </Button>
          </div>
        </header>
        <div className="app-body">
          <div className="page-scroll" ref={page}>
            {storageWarning && (
              <div className="storage-warning" role="alert">
                Changes cannot be saved in this tab. Keep it open to retain your
                plan.
              </div>
            )}
            {issues.length > 0 && (
              <section
                className="recovery-notices"
                aria-label="Plans that need attention"
              >
                {issues.map((issue) => {
                  const ids = assignmentIds(issue.assignment),
                    a = state.acts.find((a) => a.id === ids[0])
                  const title = ids
                    .map((id) => state.acts.find((a) => a.id === id)?.title)
                    .join(" + ")
                  return (
                    <div className="recovery-card" key={issue.key}>
                      <AlertTriangle size={20} />
                      <div>
                        <h2>
                          {title} no longer fits
                          {issue.gap ? ` before ${issue.gap.next.title}` : ""}.
                        </h2>
                        <p>
                          {issue.reason} Your assignment has been kept until you
                          change it.
                        </p>
                        <div className="button-row">
                          {a && (
                            <Button
                              variant="secondary"
                              size="small"
                              onClick={() => openFindTime(a, issue.key)}
                            >
                              Find another time
                            </Button>
                          )}
                          {issue.gap && (
                            <Button
                              size="small"
                              onClick={() => {
                                clearAssignment(issue.key)
                                exploreGap(effective(issue.gap!))
                              }}
                            >
                              Choose a shorter activity
                            </Button>
                          )}
                          <Button
                            size="small"
                            onClick={() => clearAssignment(issue.key)}
                          >
                            Remove assignment
                          </Button>
                          {issue.gap && (
                            <Button
                              size="small"
                              onClick={() => choose(issue.gap!, "open")}
                            >
                              <Leaf size={14} />
                              Keep gap open
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </section>
            )}
            {tab === "today" && (
              <CampusToday
                state={state}
                gap={rightGap}
                selection={selection}
                actions={actions}
                onPlan={pageToPlan}
                onAddCommitment={() => addCommitment(0)}
              />
            )}
            {tab === "plan" && (
              <PlanAhead
                state={state}
                day={planDay}
                gap={planGap}
                selectedId={selection.id}
                selectedLocation={selection.location}
                actions={actions}
                onDay={(day) => {
                  setPlanDay(day)
                  setPlanKey(undefined)
                }}
                onGap={pickGap}
                onCommitment={openCommitment}
                onAdd={() => addCommitment(planDay)}
              />
            )}
            {tab === "map" && (
              <MapExplorer
                state={
                  mapWindow && mapBase ? remainingState(state, mapBase) : state
                }
                gap={mapGap}
                figures={mapBase && gapFigures(state, mapBase)}
                planned={mapPlanned}
                remaining={!!mapWindow}
                selection={selection}
                actions={mapActions}
                onGap={pickGap}
                onCommitment={openCommitment}
                onPlan={pageToPlan}
                onLabels={(mapLabels) => setState({ ...state, mapLabels })}
                onReturn={mapReturn ? returnFromMap : undefined}
                returnLabel={
                  mapReturn?.detail
                    ? "Return to activity"
                    : mapReturn?.tab === "today"
                      ? mapGap?.key === rightGap?.key
                        ? "Return to Right Now"
                        : "Continue in Plan"
                      : "Return to gap"
                }
              />
            )}
            {tab === "acts" && (
              <Activities
                state={state}
                onAdd={() => setModal({ kind: "activity" })}
                onDetails={(a) => {
                  setSelection({ id: a.id })
                  setModal({ kind: "details", id: a.id, gapKey: rightGap?.key })
                }}
                onEdit={(activity) => setModal({ kind: "activity", activity })}
                onToggle={(a) => complete([a.id], !a.done)}
              />
            )}
            {tab === "settings" && (
              <Settings
                state={state}
                gap={rightGap}
                onPrefs={changePrefs}
                onTime={changeTime}
                onSetup={() => setModal({ kind: "setup" })}
                onReset={() => setModal({ kind: "reset" })}
                onSwitch={openSwitch}
              />
            )}
          </div>
        </div>
      </div>
      {notice && (
        <Toast
          notice={notice}
          canUndo={history.length > 0}
          paused={!!modal}
          onUndo={undo}
          onDismiss={() => setNotice(null)}
        />
      )}
      {modal?.kind === "details" && detailActivity && (
        <ActivityDetails
          activity={detailActivity}
          gap={detailGap}
          state={
            detailWindow && detailBase
              ? remainingState(state, detailBase)
              : state
          }
          location={modal.location}
          actions={detailActions}
          onClose={() => setModal(null)}
          onEdit={() =>
            setModal({
              kind: "activity",
              activity: detailActivity,
              returnTo: modal,
            })
          }
          onDelete={() =>
            setModal({ kind: "delete", id: detailActivity.id, returnTo: modal })
          }
          onToggle={() => complete([detailActivity.id], !detailActivity.done)}
          onGap={(g, a) => {
            exploreGap(g, a)
            if (modal.location)
              setSelection({ id: a.id, location: modal.location })
          }}
        />
      )}
      {modal?.kind === "activity" && (
        <ActivityForm
          initial={modal.activity}
          onSave={saveActivity}
          onClose={() => setModal(modal.returnTo ?? null)}
          onDelete={
            modal.activity
              ? () =>
                  setModal({
                    kind: "delete",
                    id: modal.activity!.id,
                    returnTo: modal,
                  })
              : undefined
          }
        />
      )}
      {modal?.kind === "commitment" && (
        <CommitmentForm
          initial={modal.commitment}
          day={modal.day}
          commitments={state.cs}
          onSave={saveCommitment}
          onClose={() => setModal(null)}
          onCancel={
            modal.commitment ? () => toggleCancel(modal.commitment!) : undefined
          }
        />
      )}
      {modal?.kind === "delete" && (
        <Confirmation
          title="Delete activity?"
          confirm="Delete activity"
          onClose={() => setModal(modal.returnTo ?? null)}
          onConfirm={() => deleteActivity(modal.id)}
        >
          This activity will be removed from your list and any plans. You can
          undo the deletion.
        </Confirmation>
      )}
      {modal?.kind === "reset" && (
        <Confirmation
          title="Reset this schedule?"
          confirm="Reset schedule"
          onClose={() => setModal(null)}
          onConfirm={() => {
            const base = startingState(state)
            change(
              base,
              state.persona
                ? `Schedule reset to ${PERSONAS[state.persona].name}’s demo data.`
                : "Schedule reset.",
              "Your changes are back.",
            )
            setModal(null)
            setTab("today")
            setSelection(initialSelection(base))
          }}
        >
          This puts the activities, commitments, choices, and preferences in
          this tab back to where{" "}
          {state.persona ? PERSONAS[state.persona].short : "you"} started. You
          can undo this change.
        </Confirmation>
      )}
      {modal?.kind === "help" && (
        <HelpSheet
          tab={tab}
          persona={state.persona ? PERSONAS[state.persona] : undefined}
          onClose={() => setModal(null)}
          onSwitch={() => setModal({ kind: "picker" })}
        />
      )}
      {modal?.kind === "switch" && (
        <Confirmation
          title="Switch student?"
          confirm="Choose a student"
          onClose={() => setModal(null)}
          onConfirm={() => setModal({ kind: "picker" })}
        >
          You have changed this schedule. Switching replaces it with another
          student’s demo data. You can undo the switch.
        </Confirmation>
      )}
      {modal?.kind === "picker" && (
        <PersonaPicker
          current={state.persona}
          onClose={() => setModal(null)}
          onChoose={(id) => startAs(id, false)}
          onEmpty={() => startAs("empty", false)}
        />
      )}
      {!state.onboarded && !pendingSetup && (
        <PersonaPicker
          onChoose={(id) => startAs(id, true)}
          onEmpty={() => startAs("empty", true)}
        />
      )}
      {(modal?.kind === "setup" || (!state.onboarded && pendingSetup)) && (
        <SetupForm
          prefs={state.prefs}
          gap={rightGap}
          onClose={() => {
            setModal(null)
            setPendingSetup(false)
            if (!state.onboarded) setState({ ...state, onboarded: true })
          }}
          onSave={(prefs) => {
            change(
              { ...state, prefs, onboarded: true },
              "Planning preferences saved.",
              state.onboarded
                ? "Your earlier preferences are back."
                : "Back to choosing a student.",
            )
            setPendingSetup(false)
            setModal(null)
          }}
        />
      )}
      {findModal && (
        <Sheet
          title={`Find time for ${findingActivities.map((a) => a.title).join(" + ")}`}
          onClose={() => setModal(null)}
        >
          <div className="form-stack">
            <p className="muted">
              Walking, setup, deadlines, and your arrival buffer are included.
              Gaps you kept open are left alone.
            </p>
            {findingChoices.length ? (
              findingChoices.map(({ g, sequence }) => (
                <div key={g.key} className="found-gap">
                  <div className="section-heading">
                    <h3>
                      {DAYS[g.day]} · {fmt(g.start)}–{fmt(g.end)}
                    </h3>
                    <FitBadge fit={sequence.fit} />
                  </div>
                  <p>
                    Before {g.next.title} · {g.next.location}
                  </p>
                  <p>
                    {sequence.remaining} min remaining · {sequence.walking} min
                    total walking · {detourLabel(sequence.extraTravel)}
                  </p>
                  <Button variant="primary" onClick={() => useFoundGap(g)}>
                    {moving ? "Move here" : "View this gap"}
                    <ArrowRight size={14} />
                  </Button>
                </div>
              ))
            ) : (
              <EmptyState title="No available gap fits yet.">
                <p>
                  Try a shorter activity, adjust a commitment, or add a future
                  day to your schedule.
                </p>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setModal(null)
                    setTab("plan")
                  }}
                >
                  Open Plan
                </Button>
              </EmptyState>
            )}
          </div>
        </Sheet>
      )}
      {modal?.kind === "clock" && (
        <Sheet title="Planning clock" onClose={() => setModal(null)}>
          <div className="form-stack">
            <p className="muted">
              Use a different time to see what remains in today’s gaps.
            </p>
            <Field label="Time used for Right Now">
              <input
                type="time"
                value={toStr(state.now)}
                onChange={(e) => {
                  if (e.target.value) changeTime(toMin(e.target.value))
                }}
              />
            </Field>
            <RangeInput
              aria-label="Planning time"
              min={420}
              max={1320}
              step={5}
              value={state.now}
              onChange={(e) => changeTime(Number(e.target.value))}
            />
            <div className="section-heading small muted">
              <span>7:00 AM</span>
              <span>10:00 PM</span>
            </div>
            <Button variant="primary" onClick={() => setModal(null)}>
              Done
            </Button>
          </div>
        </Sheet>
      )}
    </div>
  )
}
