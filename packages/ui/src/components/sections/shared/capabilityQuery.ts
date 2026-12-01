export function matchesCapabilityQuery(
  query: string,
  ...fields: ReadonlyArray<string | null | undefined>
): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return fields.some((field) => field != null && field.toLowerCase().includes(needle));
}
