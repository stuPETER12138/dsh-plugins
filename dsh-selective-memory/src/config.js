export const DEFAULTS = Object.freeze({
  defaultReadMode: 'off',
  defaultWriteMode: 'off',
  autoApproveConfidence: 0.75,
  budgetTokens: 1000,
  recallMinScore: 0.35,
  recallDeadlineMs: 300,
  candidateTtlDays: 30,
  workingTtlHours: 72,
  idleConsolidateMinutes: 45,
  extractIdleMinutes: 10,
  maxWindowTurns: 12,
  reflectionMinEvidence: 2,
  reflectionMinConfidence: 0.70,
  procedureMinSuccesses: 3,
  maxActiveReflectionsPerSpace: 50,
  maxWritesPerSession: 20,
  semanticTopK: 5,
  reflectiveTopK: 2,
  proceduralTopK: 1,
  manualTopK: 5,
  halfLifeDays: Object.freeze({ semantic: 180, episodic: 90, procedural: 365, reflective: 120 }),
  dataDirName: 'dsh-selective-memory',
})

export function resolveConfig(input = {}) {
  if (input === null || typeof input !== 'object') input = {}
  return {
    ...DEFAULTS,
    ...input,
    halfLifeDays: { ...DEFAULTS.halfLifeDays, ...(input.halfLifeDays ?? {}) },
  }
}

// Only numeric settings and the two mode selectors belong in the host form.
export function buildConfigSchema(Schema) {
  const numbers = (values) => Object.fromEntries(Object.entries(values)
    .filter(([, value]) => typeof value === 'number')
    .map(([key, value]) => [key, Schema.number().default(value)]))
  return Schema.object({
    defaultReadMode: Schema.union(['off', 'on-demand', 'auto']).default(DEFAULTS.defaultReadMode),
    defaultWriteMode: Schema.union(['off', 'candidates', 'auto']).default(DEFAULTS.defaultWriteMode),
    ...numbers(DEFAULTS),
    halfLifeDays: Schema.object(numbers(DEFAULTS.halfLifeDays)),
  })
}
