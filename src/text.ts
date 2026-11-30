/** Bounded text helpers shared by adapters and host-visible payloads. */
export function clip(value: unknown, max: number): string {
  const text = String(value ?? '');
  return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…`;
}

export function capArray<T>(values: readonly T[] | undefined, max: number): T[] {
  return Array.isArray(values) ? values.slice(0, max) : [];
}
