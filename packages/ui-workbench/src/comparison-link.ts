// Read/write only the pin parameter. Preserve the host's workspace, basename,
// hash-vs-history routing, and other view parameters. No second router.
function compareRoute(href: string) {
  if (!href) return null;
  const outer = new URL(href);
  if (outer.protocol !== "https:" && outer.protocol !== "http:") return null;
  const hash = outer.hash.startsWith("#/");
  const route = hash ? new URL(outer.hash.slice(1), outer.origin) : outer;
  return /\/compare\/?$/.test(route.pathname) ? { outer, route, hash } : null;
}

export function linkedComparisonIds(href: string): string[] | null {
  const raw = compareRoute(href)?.route.searchParams.get("ids");
  if (raw == null) return null;
  const ids = new Set<string>();
  for (const encoded of raw.split(",")) {
    try { if (encoded) ids.add(decodeURIComponent(encoded)); } catch { /* malformed pasted ID */ }
  }
  return [...ids];
}

export function comparisonPermalink(href: string, ids: readonly string[]): string | null {
  const target = compareRoute(href);
  if (!target || ids.length < 2 || ids.length > 4) return null;
  const { outer, route, hash } = target;
  // Escape each ID separately so commas and percent signs inside an ID round-trip.
  route.searchParams.set("ids", ids.map(encodeURIComponent).join(","));
  if (hash) outer.hash = route.pathname + route.search;
  return outer.href;
}
