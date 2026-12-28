import { useEffect, useRef, type ReactElement } from "react";
import { Icon, type IconName } from "./icons.js";

export type TourTargetId = "left-menu" | "import-controls" | "graph-stage" | "global-search" | "right-inspector";

export interface OnboardingStep {
  readonly id: TourTargetId;
  readonly icon: IconName;
  readonly title: string;
  readonly body: string;
  readonly placement: "beside-rail" | "below-topbar" | "center-stage" | "beside-inspector";
}

export const ONBOARDING_STORAGE_KEY = "ose:onboarding-seen";

export const ONBOARDING_STEPS: readonly OnboardingStep[] = [
  {
    id: "graph-stage",
    icon: "concept",
    title: "Start with a concept",
    body: "Choose a circle in the graph to make it the focus. Its definition and evidence open in the inspector without leaving the workspace.",
    placement: "center-stage"
  },
  {
    id: "right-inspector",
    icon: "vocab",
    title: "Follow the evidence",
    body: "Read the selected concept's definition, relationships, rules, mappings, and exact source lines. Switch to Canonical IR when you need the normalized view.",
    placement: "beside-inspector"
  },
  {
    id: "left-menu",
    icon: "sidebar",
    title: "Move between semantic views",
    body: "Use the left menu for concept exploration, lineage, mappings, governance, diagnostics, and comparisons.",
    placement: "beside-rail"
  },
  {
    id: "global-search",
    icon: "search",
    title: "Instant Semantic Search",
    body: "Press / or Ctrl+K to search concepts, synonyms, localized country terms, and SQL mappings with multi-facet filtering.",
    placement: "below-topbar"
  },
  {
    id: "import-controls",
    icon: "upload",
    title: "Bring in another workspace",
    body: "Open Import—or drop YAML, JSON, or ZIP files anywhere in the window. Your files stay in the browser.",
    placement: "beside-rail"
  }
];

export interface OnboardingTourProps {
  readonly open: boolean;
  readonly stepIndex: number;
  readonly onStepChange: (nextStep: number) => void;
  readonly onDismiss: () => void;
}

export function OnboardingTour({
  open,
  stepIndex,
  onStepChange,
  onDismiss
}: OnboardingTourProps): ReactElement | null {
  const cardRef = useRef<HTMLElement>(null);
  const onStepChangeRef = useRef(onStepChange);
  const onDismissRef = useRef(onDismiss);
  onStepChangeRef.current = onStepChange;
  onDismissRef.current = onDismiss;

  useEffect(() => {
    if (!open) return;
    cardRef.current?.focus();
  }, [open, stepIndex]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || document.querySelector("dialog:modal")) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.matches('input, textarea, select, [role="textbox"], [role="combobox"]'))
      ) {
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        onDismissRef.current();
      } else if (event.key === "ArrowRight" && stepIndex < ONBOARDING_STEPS.length - 1) {
        onStepChangeRef.current(stepIndex + 1);
      } else if (event.key === "ArrowLeft" && stepIndex > 0) {
        onStepChangeRef.current(stepIndex - 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [open, stepIndex]);

  if (!open) return null;
  const clamped = Math.max(0, Math.min(ONBOARDING_STEPS.length - 1, stepIndex));
  const step = ONBOARDING_STEPS[clamped]!;
  const isLast = clamped === ONBOARDING_STEPS.length - 1;

  return (
    <aside
      ref={cardRef}
      className="ose-tour-card"
      tabIndex={-1}
      data-placement={step.placement}
      data-tour-step={step.id}
      data-testid="onboarding-tour"
      aria-label="First-time user guide"
      aria-live="polite"
    >
      <div className="ose-tour-head">
        <span className="ose-tour-icon-wrap">
          <Icon name={step.icon} size={16} />
        </span>
        <div className="ose-tour-meta">
          <small className="ose-tour-step-count">
            Quick Tour · Step {clamped + 1} of {ONBOARDING_STEPS.length}
          </small>
          <h3>{step.title}</h3>
        </div>
        <button
          type="button"
          className="ose-modal-close"
          aria-label="Close user guide"
          onClick={onDismiss}
        >
          <Icon name="close" size={15} />
        </button>
      </div>
      <p className="ose-tour-body">{step.body}</p>
      <div className="ose-tour-footer">
        <div className="ose-tour-dots" aria-hidden="true">
          {ONBOARDING_STEPS.map((s, idx) => (
            <span
              key={s.id}
              className="ose-tour-dot"
              data-active={idx === clamped ? "true" : undefined}
            />
          ))}
        </div>
        <div className="ose-tour-actions">
          <button type="button" className="ose-btn-ghost" onClick={onDismiss}>
            Skip
          </button>
          {clamped > 0 && (
            <button
              type="button"
              className="ose-btn-secondary"
              onClick={() => onStepChange(clamped - 1)}
            >
              Previous
            </button>
          )}
          <button
            type="button"
            className="ose-btn-primary"
            onClick={() => (isLast ? onDismiss() : onStepChange(clamped + 1))}
          >
            {isLast ? "Done" : "Next"}
          </button>
        </div>
      </div>
    </aside>
  );
}
