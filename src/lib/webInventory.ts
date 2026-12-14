// Another client may have changed the quantity since the collection loaded.
// Keep the old delta calculation for servers that omit the absolute count.
export function applyCardQuantity(
  owned: Record<string, number>, id: string, newQuantity: number | undefined, delta: 1 | -1
) {
  const next = { ...owned };
  const quantity = newQuantity ?? (owned[id] || 0) + delta;
  if (quantity > 0) next[id] = quantity;
  else delete next[id];
  return next;
}
