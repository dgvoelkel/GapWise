import { useEffect, useRef, useState } from "react"
import { AlertTriangle, RotateCcw, X } from "lucide-react"
import { Button } from "./ui"

export type Notice = {
  text: string
  tone: "success" | "error"
}
const VISIBLE_MS = 6000

/** Confirmation with Undo, fixed on screen wherever the page is scrolled. */
export default function Toast({
  notice,
  canUndo,
  paused,
  onUndo,
  onDismiss,
}: {
  notice: Notice
  canUndo: boolean
  /** A dialog covers the toast, so its time hasn't started yet. */
  paused: boolean
  onUndo: () => void
  onDismiss: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const dismiss = useRef(onDismiss)
  dismiss.current = onDismiss
  useEffect(() => {
    // A button removed while focused never blurs, so re-check on each notice.
    if (!box.current?.contains(document.activeElement)) setFocused(false)
  }, [notice])
  const held = hovered || focused || paused
  useEffect(() => {
    if (held) return
    const timer = setTimeout(() => dismiss.current(), VISIBLE_MS)
    return () => clearTimeout(timer)
  }, [notice, held])
  return (
    <div
      ref={box}
      className={`app-toast is-${notice.tone}`}
      role="status"
      onPointerEnter={(e) => e.pointerType === "mouse" && setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      // Keyboard focus only: a mouse click on Undo shouldn't pin the toast open.
      onFocus={(e) => setFocused(e.target.matches(":focus-visible"))}
      onBlur={() => setFocused(false)}
    >
      {notice.tone === "error" && <AlertTriangle size={17} aria-hidden="true" />}
      <span className="app-toast-text">{notice.text}</span>
      {canUndo && notice.tone !== "error" && (
        <Button size="small" onClick={onUndo}>
          <RotateCcw size={14} />
          Undo
        </Button>
      )}
      <Button
        size="icon"
        aria-label="Dismiss notification"
        onClick={onDismiss}
      >
        <X size={16} />
      </Button>
    </div>
  )
}
