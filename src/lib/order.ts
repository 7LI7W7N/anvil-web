/** Manual order first (as stored), then everything else in its incoming order. Stable. Shared by server and UI. */
export function arrange<T extends { id: string }>(list: readonly T[], order: readonly string[] | undefined): T[] {
  if (!order?.length) return [...list];
  const rank = new Map(order.map((id, i) => [id, i]));
  const last = order.length;
  return [...list].sort((a, b) => (rank.get(a.id) ?? last) - (rank.get(b.id) ?? last));
}
