import type { ReactElement } from "react";

export type IconName =
  | "back"
  | "sidebar"
  | "upload"
  | "github"
  | "summary"
  | "folder"
  | "file"
  | "concept"
  | "domains"
  | "lineage"
  | "mappings"
  | "derivations"
  | "vocab"
  | "profiles"
  | "compare"
  | "converters"
  | "diagnostics"
  | "guide"
  | "search"
  | "close";

export function Icon({ name, size = 16 }: { readonly name: IconName; readonly size?: number }): ReactElement {
  const props = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.85,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
    className: "ose-icon"
  };

  switch (name) {
    case "back":
      return <svg {...props}><path d="M19 12H5" /><path d="m12 19-7-7 7-7" /></svg>;
    case "sidebar":
      return <svg {...props}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></svg>;
    case "upload":
      return <svg {...props}><path d="M12 16V4" /><path d="m7 9 5-5 5 5" /><path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" /></svg>;
    case "github":
      return <svg {...props}><circle cx="6" cy="6" r="2.5" /><circle cx="18" cy="6" r="2.5" /><circle cx="6" cy="18" r="2.5" /><path d="M6 8.5v7" /><path d="M18 8.5a6 6 0 0 1-6 6H6" /></svg>;
    case "summary":
      return <svg {...props}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /><path d="m9 15 2 2 4-4" /></svg>;
    case "folder":
      return <svg {...props}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>;
    case "file":
      return <svg {...props}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /></svg>;
    case "concept":
      return <svg {...props}><circle cx="12" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="18" r="3" /><path d="m10.5 8.6-3 6.8" /><path d="m13.5 8.6 3 6.8" /></svg>;
    case "domains":
      return <svg {...props}><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></svg>;
    case "lineage":
      return <svg {...props}><circle cx="5" cy="12" r="2.5" /><circle cx="19" cy="6" r="2.5" /><circle cx="19" cy="18" r="2.5" /><path d="M7.5 11 16.5 7" /><path d="M7.5 13 16.5 17" /></svg>;
    case "mappings":
      return <svg {...props}><path d="m12 3 9 4.5-9 4.5-9-4.5Z" /><path d="m3 12 9 4.5 9-4.5" /><path d="m3 16.5 9 4.5 9-4.5" /></svg>;
    case "derivations":
      return <svg {...props}><path d="M18 4H6l6 8-6 8h12" /></svg>;
    case "vocab":
      return <svg {...props}><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5a2.5 2.5 0 0 0-2.5 2.5z" /><path d="M8 7h8" /><path d="M8 11h6" /></svg>;
    case "profiles":
      return <svg {...props}><path d="M12 3 4 7v5c0 5 3.4 8.3 8 9 4.6-.7 8-4 8-9V7z" /><path d="m9 12 2 2 4-4" /></svg>;
    case "compare":
      return <svg {...props}><rect x="3" y="4" width="7" height="16" rx="1.5" /><rect x="14" y="4" width="7" height="16" rx="1.5" /></svg>;
    case "converters":
      return <svg {...props}><path d="m16 3 4 4-4 4" /><path d="M20 7H4" /><path d="m8 21-4-4 4-4" /><path d="M4 17h16" /></svg>;
    case "diagnostics":
      return <svg {...props}><circle cx="12" cy="12" r="9" /><path d="M12 8v4.5" /><path d="M12 16h.01" /></svg>;
    case "guide":
      return <svg {...props}><circle cx="12" cy="12" r="9" /><polygon points="10 10 16 8 14 14 8 16 10 10" /></svg>;
    case "search":
      return <svg {...props}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>;
    case "close":
      return <svg {...props}><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>;
  }
}
