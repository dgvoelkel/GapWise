import {
  Children,
  cloneElement,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactElement,
  type ReactNode,
} from "react"
import {
  type Activity,
  type Commitment,
  type Gap,
  type Prefs,
  type Priority,
  DAYS,
  LOC_NAMES,
  categoryOf,
  commitmentError,
  energyOf,
  travel,
} from "./logic"
import { Trash2 } from "lucide-react"
import { Sheet } from "./components"
import { COMMITMENT_HINT } from "./copy"
import { Button } from "./ui"

export const toStr = (m: number) =>
  !Number.isFinite(m)
    ? ""
    : `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`
export const toMin = (s: string) => {
  const [h, m] = s.split(":").map(Number)
  return h * 60 + m
}
export function Field({
  label,
  children,
  hint,
  error,
  required = false,
}: {
  label: string
  children: ReactNode
  hint?: string
  /** Shown under the field, and linked to it for screen readers. */
  error?: string
  required?: boolean
}) {
  const id = useId()
  const child = Children.only(children) as ReactElement<{
    id?: string
    "aria-describedby"?: string
    "aria-invalid"?: boolean
    "aria-required"?: boolean
  }>
  const inputId = child.props.id ?? id
  const describedBy = [
    child.props["aria-describedby"],
    hint && `${id}-hint`,
    error && `${id}-error`,
  ].filter(Boolean)
  return (
    <div className={`field ${error ? "has-error" : ""}`}>
      <label
        htmlFor={inputId}
        className={required ? "is-required" : undefined}
      >
        {label}
      </label>
      {cloneElement(child, {
        id: inputId,
        "aria-describedby": describedBy.join(" ") || undefined,
        "aria-invalid": error ? true : undefined,
        "aria-required": required || undefined,
      })}
      {hint && <small id={`${id}-hint`}>{hint}</small>}
      {error && (
        <p className="field-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
/**
 * Live validation: a field's message shows once the field has been touched
 * (changed or left), and a failed submit shows all of them and moves focus to
 * the first invalid field.
 */
function useLiveErrors<K extends string>(errors: Record<K, string>) {
  const form = useRef<HTMLFormElement>(null)
  const [touched, setTouched] = useState<Partial<Record<K, boolean>>>({})
  const touch = (...keys: K[]) =>
    setTouched((t) => ({
      ...t,
      ...Object.fromEntries(keys.map((k) => [k, true])),
    }))
  return {
    form,
    touch,
    // Leaving a field by pressing a button must not move that button mid-click.
    onBlur: (key: K) => () => {
      setTimeout(() => touch(key), 200)
    },
    shown: (key: K) => (touched[key] ? errors[key] : ""),
    /** True when everything is valid. */
    check: () => {
      const keys = Object.keys(errors) as K[]
      touch(...keys)
      if (keys.every((k) => !errors[k])) return true
      requestAnimationFrame(() =>
        form.current
          ?.querySelector<HTMLElement>('[aria-invalid="true"]')
          ?.focus(),
      )
      return false
    },
  }
}
const REQUIRED_NOTE = (
  <p className="required-note">
    <span aria-hidden="true">*</span> Required
  </p>
)
export function BufferSelector({
  value,
  onChange,
}: {
  value: number
  onChange: (value: number) => void
}) {
  const [custom, setCustom] = useState(![0, 5, 10, 15].includes(value))
  return (
    <div>
      <div className="segmented" aria-label="Arrival buffer">
        {[0, 5, 10, 15].map((n) => (
          <Button
            key={n}
            aria-pressed={!custom && value === n}
            className={!custom && value === n ? "is-active" : ""}
            onClick={() => {
              setCustom(false)
              onChange(n)
            }}
          >
            {n} min
          </Button>
        ))}
        <Button
          aria-pressed={custom}
          className={custom ? "is-active" : ""}
          onClick={() => setCustom(true)}
        >
          Custom
        </Button>
      </div>
      {custom && (
        <Field label="Custom buffer (minutes)">
          <input
            type="number"
            min={0}
            max={60}
            value={value}
            onChange={(e) =>
              onChange(Math.max(0, Math.min(60, Number(e.target.value))))
            }
          />
        </Field>
      )}
    </div>
  )
}
/** What each pace means, on a walk this student is about to make. */
export function PaceExample({ gap, prefs }: { gap?: Gap; prefs: Prefs }) {
  const from = gap?.prev.location ?? "Gibson Hall"
  const to =
    gap && gap.next.location !== from
      ? gap.next.location
      : from === "Howard-Tilton Library"
        ? "Gibson Hall"
        : "Howard-Tilton Library"
  const at = (pace: Prefs["pace"]) => travel(from, to, { ...prefs, pace })
  return (
    <p className="pace-example">
      {from} → {to}: <b>{at("relaxed")} min</b> relaxed ·{" "}
      <b>{at("normal")}</b> normal · <b>{at("brisk")}</b> brisk.
    </p>
  )
}
export function ActivityForm({
  initial,
  onSave,
  onClose,
  onDelete,
}: {
  initial?: Activity
  onSave: (a: Activity) => void
  onClose: () => void
  onDelete?: () => void
}) {
  const [a, setA] = useState<Activity>(() =>
    initial
      ? { ...initial, category: categoryOf(initial), energy: energyOf(initial) }
      : {
          id: crypto.randomUUID(),
          title: "",
          duration: 20,
          locations: [],
          flexibleLocation: true,
          priority: "should",
          category: "errand",
          energy: "low",
          setup: 0,
        },
  )
  const [deadline, setDeadline] = useState(a.deadline != null)
  const [window, setWindow] = useState(!!a.preferred)
  const { form, touch, onBlur, shown, check } = useLiveErrors({
    title: a.title.trim() ? "" : "Enter an activity name.",
    duration:
      !Number.isFinite(a.duration) || a.duration < 1 || a.duration > 480
        ? "Duration must be between 1 and 480 minutes."
        : "",
    setup:
      (a.setup ?? 0) < 0 || (a.setup ?? 0) > 120
        ? "Setup time must be between 0 and 120 minutes."
        : "",
    location:
      !a.flexibleLocation && !a.locations.length
        ? "Choose a location or allow a flexible location."
        : "",
    deadline:
      deadline && (!Number.isFinite(a.deadline) || a.deadline! < 0)
        ? "Choose a deadline time."
        : "",
    // Written so that a cleared time (NaN) counts as invalid too.
    window:
      window && !(a.preferred && a.preferred[1] > a.preferred[0])
        ? "The time window must end after it starts."
        : "",
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!check()) return
    onSave({
      ...a,
      title: a.title.trim(),
      deadline: deadline ? a.deadline : undefined,
      deadlineDay: deadline ? (a.deadlineDay ?? 0) : undefined,
      preferred: window ? a.preferred : undefined,
      required: window && a.required,
    })
  }
  return (
    <Sheet title={initial ? "Edit activity" : "Add activity"} onClose={onClose}>
      <form className="form-stack" ref={form} noValidate onSubmit={submit}>
        {REQUIRED_NOTE}
        <Field label="Activity name" required error={shown("title")}>
          <input
            maxLength={100}
            value={a.title}
            placeholder="e.g. Pick up a package"
            onBlur={onBlur("title")}
            onChange={(e) => {
              touch("title")
              setA({ ...a, title: e.target.value })
            }}
          />
        </Field>
        <div className="form-row">
          <Field label="Duration (minutes)" required error={shown("duration")}>
            <input
              type="number"
              min={1}
              max={480}
              value={a.duration}
              onBlur={onBlur("duration")}
              onChange={(e) => {
                touch("duration")
                setA({ ...a, duration: Number(e.target.value) })
              }}
            />
          </Field>
          <Field label="Setup time (minutes)" error={shown("setup")}>
            <input
              type="number"
              min={0}
              max={120}
              value={a.setup ?? 0}
              onBlur={onBlur("setup")}
              onChange={(e) => {
                touch("setup")
                setA({ ...a, setup: Number(e.target.value) })
              }}
            />
          </Field>
        </div>
        <Field label="Priority">
          <select
            value={a.priority}
            onChange={(e) =>
              setA({ ...a, priority: e.target.value as Priority })
            }
          >
            <option value="must">Must do</option>
            <option value="should">Should do</option>
            <option value="optional">Optional</option>
          </select>
        </Field>
        <div className="form-row">
          <Field label="Category">
            <select
              value={a.category}
              onChange={(e) =>
                setA({
                  ...a,
                  category: e.target.value as Activity["category"],
                  isRest: e.target.value === "rest",
                })
              }
            >
              <option value="study">Study</option>
              <option value="food">Food & coffee</option>
              <option value="move">Movement</option>
              <option value="errand">Errands</option>
              <option value="rest">Rest</option>
            </select>
          </Field>
          <Field label="Energy needed">
            <select
              value={a.energy}
              onChange={(e) =>
                setA({ ...a, energy: e.target.value as Activity["energy"] })
              }
            >
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </select>
          </Field>
        </div>
        <Field label="Campus location" error={shown("location")}>
          <select
            value={a.locations[0] ?? ""}
            onBlur={onBlur("location")}
            onChange={(e) =>
              setA({
                ...a,
                locations: e.target.value ? [e.target.value] : [],
                flexibleLocation: e.target.value ? a.flexibleLocation : true,
              })
            }
          >
            <option value="">Any nearby location</option>
            {LOC_NAMES.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        </Field>
        <label className="check-field">
          <input
            type="checkbox"
            checked={!!a.flexibleLocation}
            onChange={(e) => {
              touch("location")
              setA({ ...a, flexibleLocation: e.target.checked })
            }}
          />
          <span>Location is flexible</span>
        </label>
        <details className="form-disclosure">
          <summary>Other possible locations</summary>
          <div className="location-options">
            {LOC_NAMES.map((l) => (
              <label className="check-field" key={l}>
                <input
                  type="checkbox"
                  checked={a.locations.includes(l)}
                  onChange={(e) =>
                    setA({
                      ...a,
                      locations: e.target.checked
                        ? [...a.locations, l]
                        : a.locations.filter((x) => x !== l),
                    })
                  }
                />
                <span>{l}</span>
              </label>
            ))}
          </div>
        </details>
        <div className="form-option-group">
          <label className="check-field">
            <input
              type="checkbox"
              checked={deadline}
              onChange={(e) => {
                setDeadline(e.target.checked)
                if (e.target.checked && a.deadline == null)
                  setA({ ...a, deadline: 780, deadlineDay: 0 })
              }}
            />
            <span>Add a deadline</span>
          </label>
          {deadline && (
            <div className="form-row">
              <Field label="Deadline day">
                <select
                  value={a.deadlineDay ?? 0}
                  onChange={(e) =>
                    setA({ ...a, deadlineDay: Number(e.target.value) })
                  }
                >
                  {DAYS.map((d, i) => (
                    <option key={i} value={i}>
                      {d}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Deadline time" required error={shown("deadline")}>
                <input
                  type="time"
                  value={toStr(a.deadline ?? 780)}
                  onBlur={onBlur("deadline")}
                  onChange={(e) => {
                    touch("deadline")
                    setA({ ...a, deadline: toMin(e.target.value) })
                  }}
                />
              </Field>
            </div>
          )}
        </div>
        <div className="form-option-group">
          <label className="check-field">
            <input
              type="checkbox"
              checked={window}
              onChange={(e) => {
                setWindow(e.target.checked)
                if (e.target.checked && !a.preferred)
                  setA({ ...a, preferred: [720, 840] })
              }}
            />
            <span>Set a preferred time window</span>
          </label>
          {window && (
            <>
              <div className="form-row">
                <Field label="Preferred start" required>
                  <input
                    type="time"
                    value={toStr(a.preferred?.[0] ?? 720)}
                    onBlur={onBlur("window")}
                    onChange={(e) => {
                      touch("window")
                      setA({
                        ...a,
                        preferred: [
                          toMin(e.target.value),
                          a.preferred?.[1] ?? 840,
                        ],
                      })
                    }}
                  />
                </Field>
                <Field label="Preferred end" required error={shown("window")}>
                  <input
                    type="time"
                    value={toStr(a.preferred?.[1] ?? 840)}
                    onBlur={onBlur("window")}
                    onChange={(e) => {
                      touch("window")
                      setA({
                        ...a,
                        preferred: [
                          a.preferred?.[0] ?? 720,
                          toMin(e.target.value),
                        ],
                      })
                    }}
                  />
                </Field>
              </div>
              <label className="check-field">
                <input
                  type="checkbox"
                  checked={!!a.required}
                  onChange={(e) => setA({ ...a, required: e.target.checked })}
                />
                <span>Only available during this window</span>
              </label>
            </>
          )}
        </div>
        <Field label="Notes (optional)">
          <textarea
            rows={2}
            maxLength={500}
            value={a.notes ?? ""}
            onChange={(e) => setA({ ...a, notes: e.target.value })}
          />
        </Field>
        <div className="form-actions">
          {onDelete && (
            <Button className="danger-text form-delete" onClick={onDelete}>
              <Trash2 size={15} />
              Delete activity
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit">
            {initial ? "Save changes" : "Save activity"}
          </Button>
        </div>
      </form>
    </Sheet>
  )
}
export const DAY_CODES = ["W", "Th", "F", "S", "Su", "M", "T"]
export function commitmentInstances(c: Commitment) {
  return DAYS.flatMap((_, day) =>
    day === c.day || c.recurrence.includes(DAY_CODES[day])
      ? [
          {
            ...c,
            id: day === c.day ? c.id : `${c.id}-${day}`,
            day,
            seriesId: c.recurrence.length ? c.id : undefined,
          },
        ]
      : [],
  )
}
export function CommitmentForm({
  initial,
  day,
  commitments,
  onSave,
  onClose,
  onCancel,
}: {
  initial?: Commitment
  day: number
  commitments: Commitment[]
  onSave: (c: Commitment) => string | undefined
  onClose: () => void
  onCancel?: () => string | undefined
}) {
  const [c, setC] = useState<Commitment>(
    initial ?? {
      id: crypto.randomUUID(),
      title: "",
      start: 840,
      end: 900,
      location: "Gibson Hall",
      day,
      recurrence: [],
      type: "class",
      source: "Manual",
    },
  )
  // A problem only saving or canceling can find.
  const [error, setError] = useState("")
  const timeError = () => {
    // The title is checked on its own, so both messages can show at once.
    for (const item of initial ? [c] : commitmentInstances(c)) {
      const problem = commitmentError({ ...item, title: "-" }, commitments)
      if (problem)
        return item.day === c.day ? problem : `${DAYS[item.day]}: ${problem}`
    }
    return ""
  }
  const { form, touch, onBlur, shown, check } = useLiveErrors({
    title: commitmentError({ ...c, canceled: true, start: 0, end: 1 }, []),
    time: timeError(),
  })
  const setTime = (next: Partial<Commitment>) => {
    touch("time")
    setC({ ...c, ...next })
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (check()) setError(onSave({ ...c, title: c.title.trim() }) ?? "")
  }
  return (
    <Sheet
      title={initial ? "Edit commitment" : "Add commitment"}
      onClose={onClose}
    >
      <p className="sheet-hint">{COMMITMENT_HINT}</p>
      <form className="form-stack" ref={form} noValidate onSubmit={submit}>
        {onCancel && initial && (
          <div className="commitment-status">
            <span>
              {initial.canceled
                ? "This commitment is canceled."
                : "Not happening? Its time joins the gaps around it."}
            </span>
            <Button
              variant="secondary"
              size="small"
              className={initial.canceled ? "" : "danger-text"}
              onClick={() => setError(onCancel() ?? "")}
            >
              {initial.canceled
                ? "Restore commitment"
                : "Cancel this commitment"}
            </Button>
          </div>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {REQUIRED_NOTE}
        <Field label="Title" required error={shown("title")}>
          <input
            maxLength={100}
            value={c.title}
            placeholder="e.g. Office hours"
            onBlur={onBlur("title")}
            onChange={(e) => {
              touch("title")
              setC({ ...c, title: e.target.value })
            }}
          />
        </Field>
        <Field label="Day">
          <select
            value={c.day}
            onChange={(e) => setTime({ day: Number(e.target.value) })}
          >
            {DAYS.map((d, i) => (
              <option key={i} value={i}>
                {d}
              </option>
            ))}
          </select>
        </Field>
        <div className="form-row">
          <Field label="Start time" required>
            <input
              type="time"
              value={toStr(c.start)}
              onBlur={onBlur("time")}
              onChange={(e) => setTime({ start: toMin(e.target.value) })}
            />
          </Field>
          <Field label="End time" required error={shown("time")}>
            <input
              type="time"
              value={toStr(c.end)}
              onBlur={onBlur("time")}
              onChange={(e) => setTime({ end: toMin(e.target.value) })}
            />
          </Field>
        </div>
        <div className="form-row">
          <Field label="Location">
            <select
              value={c.location}
              onChange={(e) => setC({ ...c, location: e.target.value })}
            >
              {LOC_NAMES.map((l) => (
                <option key={l}>{l}</option>
              ))}
            </select>
          </Field>
          <Field label="Room (optional)" hint="Shown on the block. Walking uses the building.">
            <input
              maxLength={20}
              value={c.room ?? ""}
              placeholder="e.g. 116"
              onChange={(e) =>
                setC({ ...c, room: e.target.value.trim() || undefined })
              }
            />
          </Field>
        </div>
        <Field label="Arrival buffer">
          <select
            value={c.buffer ?? ""}
            onChange={(e) =>
              setC({
                ...c,
                buffer:
                  e.target.value === "" ? undefined : Number(e.target.value),
              })
            }
          >
            <option value="">Use my default</option>
            {[0, 5, 10, 15, 20].map((n) => (
              <option key={n} value={n}>
                {n} minutes
              </option>
            ))}
          </select>
        </Field>
        {!initial && (
          <fieldset>
            <legend>Repeat on these days</legend>
            <div className="weekday-options">
              {["M", "T", "W", "Th", "F", "S", "Su"].map((d) => (
                <Button
                  key={d}
                  aria-pressed={c.recurrence.includes(d)}
                  className={c.recurrence.includes(d) ? "is-active" : ""}
                  onClick={() =>
                    setTime({
                      recurrence: c.recurrence.includes(d)
                        ? c.recurrence.filter((x) => x !== d)
                        : [...c.recurrence, d],
                    })
                  }
                >
                  {d}
                </Button>
              ))}
            </div>
            <p className="small muted">
              Adds occurrences within the seven days shown in Plan.
            </p>
          </fieldset>
        )}
        {initial && c.recurrence.length > 0 && (
          <p className="muted small">
            Repeats {c.recurrence.join(", ")}. Changes apply to this occurrence.
          </p>
        )}
        <div className="form-actions">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button variant="primary" type="submit">
            {initial ? "Save changes" : "Add to calendar"}
          </Button>
        </div>
      </form>
    </Sheet>
  )
}
export function SetupForm({
  prefs,
  gap,
  onClose,
  onSave,
}: {
  prefs: Prefs
  gap?: Gap
  onClose: () => void
  onSave: (p: Prefs) => void
}) {
  const [p, setP] = useState(prefs)
  return (
    <Sheet title="Your planning preferences" onClose={onClose}>
      <div className="form-stack">
        <p className="muted">
          Make room for walking, arriving, and everything in between.
        </p>
        <fieldset>
          <legend>Arrival buffer</legend>
          <BufferSelector
            value={p.buffer}
            onChange={(buffer) => setP({ ...p, buffer })}
          />
        </fieldset>
        <Field label="Walking pace">
          <select
            value={p.pace}
            onChange={(e) =>
              setP({ ...p, pace: e.target.value as Prefs["pace"] })
            }
          >
            <option value="relaxed">Relaxed</option>
            <option value="normal">Normal</option>
            <option value="brisk">Brisk</option>
          </select>
        </Field>
        <PaceExample gap={gap} prefs={p} />
        <Button variant="primary" onClick={() => onSave(p)}>
          Save preferences
        </Button>
      </div>
    </Sheet>
  )
}
