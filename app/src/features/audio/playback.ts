/** Anything that plays and can be paused: an audio element or a waveform. */
export interface Player {
  pause: () => void
}

let current: Player | null = null

/** Call when `player` starts: only one player is audible at a time. */
export function claimPlayback(player: Player): void {
  if (current === player) return
  current?.pause()
  current = player
}

/** Call when `player` goes away. */
export function releasePlayback(player: Player): void {
  if (current === player) current = null
}
