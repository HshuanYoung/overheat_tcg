// A v1 sandbox normally stores the full cardRef. Older editors also wrote
// card objects with a bare ID and separate rarity/adjustment fields.
export function sandboxCardRef(input: unknown): string {
  const value = input as Record<string, unknown> | null;
  const raw = typeof input === 'string' ? input :
    [value?.cardRef, value?.uniqueId, value?.id].find((r): r is string => typeof r === 'string' && !!r);
  if (!raw) return '';
  const ref = raw.trim().replace(/:ohr(?=:|$)/i, ':OHR');
  if (!/^\d{9}$/.test(ref) || typeof value?.rarity !== 'string') return ref;
  const rarity = value.rarity.toUpperCase();
  if (!/^(C|U|R|SR|UR|SER|PR|OHR)$/.test(rarity)) return ref;
  return ref + ':' + rarity + (value.adjustmentVersion === 'adjusted' ? ':adjusted' : '');
}
