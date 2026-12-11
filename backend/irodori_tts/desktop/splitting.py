"""Cut long recordings into training-sized clips at pauses, leaving out what is not speech.

A long recording is first divided into phrases at clear pauses. A phrase keeps a little
silence on each side and the rest of the pause is left out, so no clip starts or ends with a
long silence. A short phrase joins its neighbour across a brief pause, a phrase longer than a
clip is cut again at its quietest gaps, and what is too short or too quiet to be speech
(a breath, a click, room noise) is left out.
"""

from __future__ import annotations

import numpy as np

MAX_SEGMENT = 12.0
# A clip shorter than this teaches little and is mostly a breath, a filler or a fragment.
MIN_SEGMENT = 1.0
HOP = 0.01
# A silence this long ends a phrase: a sentence boundary or a pause between lines.
PAUSE = 0.5
# Silence kept before and after the speech of a clip, so no word onset or tail is clipped.
PAD = 0.15
# A phrase shorter than this joins the neighbour across a pause shorter than JOIN, so a short
# reply stays with the line it belongs to instead of being left out.
SHORT = 2.0
JOIN = 1.0
# Sound this short between silences is a click or a lip noise, not speech.
CLICK = 0.08
# Inside a phrase cuts are searched from the longest tier down: a clear gap, then a short one.
SILENCE_TIERS = (0.25, 0.12)
SILENCE_BELOW_PEAK_DB = 30.0
# Below this level a frame is silent however quiet the whole recording is (about -60 dBFS RMS).
SILENCE_FLOOR_DB = -60.0
# A phrase whose loudest moment stays this far below the recording's speech level is a
# breath or background noise.
QUIET_PHRASE_DB = 20.0


def level_db(mono: np.ndarray, rate: int) -> np.ndarray:
    """Short-time level in dB, one value per 10 ms."""
    hop = max(1, round(rate * HOP))
    frames = len(mono) // hop
    if frames == 0:
        return np.zeros(0)
    energy = np.square(mono[: frames * hop].astype(np.float64)).reshape(frames, hop).mean(axis=1)
    return 10 * np.log10(energy + 1e-12)


def speech_level(level: np.ndarray) -> float:
    return float(np.percentile(level, 90))


def quiet_frames(level: np.ndarray) -> np.ndarray:
    threshold = max(speech_level(level) - SILENCE_BELOW_PEAK_DB, SILENCE_FLOOR_DB)
    return level < threshold


def runs(mask: np.ndarray) -> list[tuple[int, int]]:
    """Frame ranges [start, end) where mask is true."""
    edges = np.flatnonzero(np.diff(np.concatenate(([0], mask.astype(np.int8), [0]))))
    return list(zip(edges[::2].tolist(), edges[1::2].tolist(), strict=True))


def silent_runs(level: np.ndarray, minimum: float) -> list[tuple[int, int]]:
    """Frame ranges [start, end) below the silence threshold that last at least `minimum` s."""
    if len(level) == 0:
        return []
    quiet = quiet_frames(level)
    wanted = round(minimum / HOP)
    return [(a, b) for a, b in runs(quiet) if b - a >= wanted]


def choose_cut(level: np.ndarray, low: float, high: float) -> float:
    """Where to cut within [low, high] seconds: the latest clear silence (its middle), else
    the latest short gap, else the quietest point. Never inside speech when a gap exists."""
    # Whole frames inside the range, so the cut can never push a segment past its limit.
    first, last = int(np.ceil(low / HOP)), min(len(level), int(high // HOP))
    for tier in SILENCE_TIERS:
        found = [(a, b) for a, b in silent_runs(level, tier) if b > first and a < last]
        if found:
            a, b = found[-1]
            a, b = max(a, first), min(b, last)
            return (a + b) / 2 * HOP
    window = max(1, round(0.05 / HOP))
    smooth = np.convolve(level[first:last], np.ones(window) / window, mode="same")
    # Latest minimum: longer segments mean fewer cuts.
    return (first + len(smooth) - 1 - int(np.argmin(smooth[::-1]))) * HOP + HOP / 2


def phrases(level: np.ndarray) -> list[tuple[int, int]]:
    """Frame ranges of speech, divided at pauses of at least PAUSE seconds."""
    quiet = quiet_frames(level)
    sound = [(a, b) for a, b in runs(~quiet) if b - a >= round(CLICK / HOP)]
    merged: list[list[int]] = []
    for a, b in sound:
        if merged and a - merged[-1][1] < round(PAUSE / HOP):
            merged[-1][1] = b
        else:
            merged.append([a, b])
    return [(a, b) for a, b in merged]


def join_short(spans: list[tuple[int, int]], max_frames: int) -> list[tuple[int, int]]:
    """Join each short phrase to the nearer neighbour across a brief pause, while the joined
    phrase still fits in a clip."""
    spans = list(spans)
    short, join = round(SHORT / HOP), round(JOIN / HOP)
    index = 0
    while index < len(spans):
        a, b = spans[index]
        if b - a >= short:
            index += 1
            continue
        options = []
        if index > 0 and a - spans[index - 1][1] < join:
            options.append((a - spans[index - 1][1], index - 1))
        if index + 1 < len(spans) and spans[index + 1][0] - b < join:
            options.append((spans[index + 1][0] - b, index + 1))
        options = [
            (gap, other)
            for gap, other in options
            if max(b, spans[other][1]) - min(a, spans[other][0]) <= max_frames
        ]
        if not options:
            index += 1
            continue
        _, other = min(options)
        low, high = sorted((index, other))
        spans[low : high + 1] = [(spans[low][0], spans[high][1])]
        # The joined phrase may still be short; look at it again.
        index = low
    return spans


def split_points(
    mono: np.ndarray, rate: int, *, max_length: float = MAX_SEGMENT
) -> list[tuple[float, float]]:
    """(start, end) seconds of the clips to keep, each at most `max_length`, in order.

    A recording no longer than `max_length` is kept whole. A longer one may leave gaps between
    its clips (pauses, noise) and leaves nothing when it holds no speech."""
    total = len(mono) / rate
    if total <= max_length:
        return [(0.0, total)]
    level = level_db(mono, rate)
    if len(level) == 0:
        return []
    reference = speech_level(level)
    window = max(1, round(0.05 / HOP))
    smooth = np.convolve(level, np.ones(window) / window, mode="same")
    pad_frames = round(PAD / HOP)
    spans = join_short(phrases(level), round(max_length / HOP) - 2 * pad_frames)
    segments: list[tuple[float, float]] = []
    for a, b in spans:
        if smooth[a:b].max() < reference - QUIET_PHRASE_DB:
            continue
        start = max(0.0, (a - pad_frames) * HOP)
        end = min(total, (b + pad_frames) * HOP)
        if end - start < MIN_SEGMENT:
            continue
        while end - start > max_length:
            cut = choose_cut(level, start + MIN_SEGMENT, min(start + max_length, end - MIN_SEGMENT))
            segments.append((start, cut))
            start = cut
        segments.append((start, end))
    return segments
