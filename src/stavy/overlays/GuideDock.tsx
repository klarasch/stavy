import { useNavigate } from "react-router-dom"
import { ArrowLeft, ArrowRight, Check, Play, RotateCcw, X } from "../icons"
import { PsButton, PsSelect } from "../chrome"
import { stepUrl } from "./TourOverlay"
import type { GuideApi } from "../guide"
import type { Scenario } from "../types"

/**
 * The dock while a guide plays: where the State selector would be, the guide's own controls. Step N of M with a
 * menu of every step to jump to, step back / forward (the same Next as the card's and the arrow keys: it clicks
 * the target, holds, waits for the app), and a plain "Exit guide" that leaves the screen exactly as it is.
 */
export function GuideDock({
  scenario,
  stepIdx,
  api,
  onExit,
  direction = "up",
  carry,
  onMenu,
}: {
  scenario: Scenario
  stepIdx: number
  api: { current: GuideApi | null }
  onExit: () => void
  direction?: "up" | "down"
  carry?: Record<string, string>
  /** The step menu opened or closed: the guide's card steps aside meanwhile (it would sit over the menu). */
  onMenu?: (open: boolean) => void
}) {
  const n = scenario.steps.length
  const last = stepIdx === n - 1
  const navigate = useNavigate()
  return (
    <span className="ps-gd" role="group" aria-label={`Guide: ${scenario.label}`} data-ps-guide>
      <PsSelect
        className="ps-gd-menu"
        onOpenChange={onMenu}
        direction={direction}
        title={`${scenario.label}: jump to a step`}
        prefix={<Play className="size-3" />}
        value={String(stepIdx)}
        display={<span className="tabular-nums">Step {stepIdx + 1} of {n}</span>}
        options={scenario.steps.map((s, i) => ({ value: String(i), label: <span className="ps-gd-step"><span className="tabular-nums ps-gd-n">{i + 1}</span>{s.title}</span> }))}
        onChange={(v) => {
          const idx = Number(v)
          if (api.current) api.current.jump(idx)
          else navigate(stepUrl(scenario, idx, carry))
        }}
      />
      <PsButton icon tip="Step back" keys={["←"]} disabled={stepIdx === 0} onClick={() => api.current?.prev()}>
        <ArrowLeft />
      </PsButton>
      <PsButton icon tip={last ? "Finish the guide" : "Step forward"} keys={last ? undefined : ["→"]} onClick={() => api.current?.next()}>
        {last ? <Check /> : <ArrowRight />}
      </PsButton>
      <PsButton className="ps-gd-exit" tip="Leave the guide, the screen stays as it is" keys={["Esc"]} onClick={onExit}>
        <X /> Exit guide
      </PsButton>
    </span>
  )
}

/** A guide whose state was changed by hand: it has stopped, and says so, with the way back. */
export function GuidePaused({ scenario, stepIdx, onResume, onExit }: { scenario: Scenario; stepIdx: number; onResume: () => void; onExit: () => void }) {
  return (
    <span className="ps-gd" role="group" aria-label="Guide paused" data-ps-guide-paused>
      <span className="ps-gd-note" role="status" title={`The state was changed, so "${scenario.label}" paused.`}>
        Guide paused
      </span>
      <PsButton className="ps-gd-resume" tip={`Back to step ${stepIdx + 1}: ${scenario.steps[stepIdx]?.title ?? ""}`} onClick={onResume}>
        <RotateCcw /> Resume at step {stepIdx + 1}
      </PsButton>
      <PsButton className="ps-gd-exit" tip="Leave the guide, the screen stays as it is" onClick={onExit}>
        <X /> Exit
      </PsButton>
    </span>
  )
}
