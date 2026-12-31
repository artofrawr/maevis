/** "A, B, and C". Hermes ships without Intl.ListFormat, so it is joined by hand. */
export function formatConjunctionList(items: ReadonlyArray<string>): string {
  if (items.length <= 2) return items.join(" and ");
  return `${items.slice(0, -1).join(", ")}, and ${items.at(-1)!}`;
}
