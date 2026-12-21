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
    id: "left-menu",
    icon: "sidebar",
    title: "Organized Left Menu",
    body: "Switch workspaces and country profiles, navigate semantic views, or open governance tools from four structured sections. Collapse to an icon rail anytime.",
    placement: "beside-rail"
  },
  {
    id: "import-controls",
    icon: "upload",
    title: "Import Local or GitHub Models",
    body: "Open the unified Import popup from the Workspace section—or drag YAML, JSON, or ZIP files anywhere into the window. Processing stays 100% in your browser.",
    placement: "beside-rail"
  },
  {
    id: "graph-stage",
    icon: "concept",
    title: "Color-Coded Spatial Graph & HUDs",
    body: "Concepts, relationships, value types, datasets, and physical sources are color-coded by domain and kind. Use corner HUDs for Table/Split parity, hop depth, and color legends.",
    placement: "center-stage"
  },
  {
    id: "global-search",
    icon: "search",
    title: "Instant Semantic Search",
    body: "Press / or Ctrl+K to search concepts, synonyms, localized country terms, and SQL mappings with multi-facet filtering.",
    placement: "below-topbar"
  },
  {
    id: "right-inspector",
    icon: "vocab",
    title: "Provenance & Canonical IR Inspector",
    body: "Click any node to inspect its exact YAML source lines, verbalizations, rules, and toggle between human-readable Definition and lossless Canonical IR.",
    placement: "beside-inspector"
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

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        onDismiss();
      } else if (event.key === "ArrowRight" && stepIndex < ONBOARDING_STEPS.length - 1) {
        onStepChange(stepIndex + 1);
      } else if (event.key === "ArrowLeft" && stepIndex > 0) {
        onStepChange(stepIndex - 1);
      }
    };
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (cardRef.current?.contains(target)) return;
      if (target.closest('[data-testid="open-tour-btn"]')) return;
      onDismiss();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [open, stepIndex, onStepChange, onDismiss]);

  if (!open) return null;
  const clamped = Math.max(0, Math.min(ONBOARDING_STEPS.length - 1, stepIndex));
  const step = ONBOARDING_STEPS[clamped]!;
  const isLast = clamped === ONBOARDING_STEPS.length - 1;

  return (
    <aside
      ref={cardRef}
      className="ose-tour-card"
      data-placement={step.placement}
      data-tour-step={step.id}
      data-testid="onboarding-tour"
      aria-label="First-time user guide"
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
