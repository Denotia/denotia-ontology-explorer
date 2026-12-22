import type { ReactElement } from "react";
import type { ExplorerNavigation } from "./navigation.js";

export function ViewModeToggle({view, onChange}: {
  readonly view: ExplorerNavigation["route"]["view"];
  readonly onChange: (view: ExplorerNavigation["route"]["view"]) => void;
}): ReactElement {
  return <div role="group" aria-label="View mode">
    {(["graph","table","split"] as const).map(mode=><button type="button" key={mode} data-testid={`toggle-${mode}-view`}
      aria-pressed={view===mode} onClick={()=>onChange(mode)}>{mode[0]!.toUpperCase()+mode.slice(1)}</button>)}
  </div>;
}
