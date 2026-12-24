/** Turns what an earlier version kept in the browser's storage into the current shape. */

/** Before version 1 a LoRA model was called a voice: `voiceId` is `loraModelId`. */
export function upgradeGenerateState(state: unknown, version: number): unknown {
  if (version >= 1 || typeof state !== 'object' || state === null || !('voiceId' in state)) {
    return state
  }
  const { voiceId, ...rest } = state
  return { loraModelId: voiceId, ...rest }
}
