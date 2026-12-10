import { http, HttpResponse } from 'msw'
import { mockUrl, refusal } from './http'

const SAMPLE_RATE = 16000

/** A 16-bit mono WAV file: a tone that swells and fades, so its waveform has a shape. */
export function mockWav(seconds: number, freq = 440): Uint8Array<ArrayBuffer> {
  const samples = Math.round(seconds * SAMPLE_RATE)
  const data = new DataView(new ArrayBuffer(44 + samples * 2))
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) data.setUint8(offset + i, value.charCodeAt(i))
  }
  text(0, 'RIFF')
  data.setUint32(4, 36 + samples * 2, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  data.setUint32(16, 16, true) // Size of this chunk.
  data.setUint16(20, 1, true) // PCM.
  data.setUint16(22, 1, true) // Channels.
  data.setUint32(24, SAMPLE_RATE, true)
  data.setUint32(28, SAMPLE_RATE * 2, true) // Bytes per second.
  data.setUint16(32, 2, true) // Bytes per frame.
  data.setUint16(34, 16, true) // Bits per sample.
  text(36, 'data')
  data.setUint32(40, samples * 2, true)
  for (let i = 0; i < samples; i += 1) {
    const time = i / SAMPLE_RATE
    const envelope = 0.2 + 0.8 * Math.abs(Math.sin(time * 4.1) * Math.cos(time * 1.3))
    const value = Math.sin(2 * Math.PI * freq * time) * envelope
    data.setInt16(44 + i * 2, Math.round(value * 0x6000), true)
  }
  return new Uint8Array(data.buffer)
}

export const MOCK_AUDIO_PATH = '/v1/history/mock/audio'

export const audioHandlers = [
  http.get(mockUrl(MOCK_AUDIO_PATH), ({ request }) => {
    return (
      refusal(request) ?? new HttpResponse(mockWav(4), { headers: { 'Content-Type': 'audio/wav' } })
    )
  }),
]
