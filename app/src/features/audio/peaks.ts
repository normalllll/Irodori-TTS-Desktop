/** The largest absolute sample of any channel in each of `count` equal slices of the audio. */
export function reducePeaks(channels: readonly Float32Array[], count: number): number[] {
  const length = channels[0]?.length ?? 0
  return Array.from({ length: Math.max(0, count) }, (_, index) => {
    const start = Math.floor((index * length) / count)
    // At least one sample, for audio with fewer samples than slices.
    const end = Math.max(start + 1, Math.floor(((index + 1) * length) / count))
    let peak = 0
    for (const samples of channels) {
      for (let i = start; i < end && i < samples.length; i += 1) {
        peak = Math.max(peak, Math.abs(samples[i] ?? 0))
      }
    }
    return peak
  })
}

/** `m:ss.s`, as the players show positions and lengths. */
export function formatTime(seconds: number): string {
  const tenths = Math.round(Math.max(0, seconds) * 10)
  const rest = ((tenths % 600) / 10).toFixed(1).padStart(4, '0')
  return `${Math.floor(tenths / 600)}:${rest}`
}
