/**
 * Spec 529 — what an OK answer did not cover, in words, or null when it is
 * complete. `*` stands for a dex list the connector never got.
 */
export const partialAnswer = (r: {
  incomplete?: boolean
  skippedDexes?: string[]
}): string | null => {
  const dexes = r.skippedDexes ?? []
  if (!r.incomplete && !dexes.length) return null
  if (dexes.includes('*')) return 'did not read the builder dexes'
  return dexes.length
    ? `did not read ${dexes.join(', ')}`
    : 'part of the account did not answer'
}
