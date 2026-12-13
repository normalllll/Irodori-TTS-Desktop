import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState, type PointerEvent, type WheelEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { imagePreview, type AvatarCrop } from '@/api/avatars'
import { apiErrorMessage } from '@/api/messages'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose } from '@/components/ui/dialog'
import { SliderField } from '@/components/ui/slider-field'
import { cropOf, move, place, type Placement, type Size } from './avatar'

/** The side of the square crop view, in CSS pixels. */
const VIEW = 240
const MAX_ZOOM = 4
/** The sizes the avatar is drawn at in the app, previewed beside the crop. */
const PREVIEW_SIZES = [42, 32, 14]

/** The picture scaled down by the backend, as an object URL, and its size. */
function usePreview(path: string | null) {
  const query = useQuery({
    queryKey: ['image-preview', path],
    queryFn: async ({ signal }) => {
      const url = URL.createObjectURL(await imagePreview(path as string, signal))
      const size = await new Promise<Size>((resolve, reject) => {
        const image = new Image()
        image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight })
        image.onerror = () => reject(new Error('The picture could not be shown'))
        image.src = url
      })
      return { url, size }
    },
    enabled: path !== null,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  })
  const url = query.data?.url
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url])
  return query
}

/** Moves and zooms a picture inside a round frame, and hands back the part to keep. */
function Cropper({
  url,
  size,
  onCrop,
}: {
  url: string
  size: Size
  onCrop: (crop: AvatarCrop) => void
}) {
  const { t } = useTranslation()
  const [zoom, setZoom] = useState(1)
  const [at, setAt] = useState<Placement>(() => place(VIEW, size, 1))
  const drag = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    onCrop(cropOf(VIEW, size, at))
  }, [at, size, onCrop])

  const zoomTo = (value: number) => {
    const next = Math.min(MAX_ZOOM, Math.max(1, value))
    setZoom(next)
    setAt((current) => place(VIEW, size, next, current))
  }

  const down = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { x: event.clientX, y: event.clientY }
  }
  const moved = (event: PointerEvent<HTMLDivElement>) => {
    const from = drag.current
    if (!from) return
    drag.current = { x: event.clientX, y: event.clientY }
    setAt((current) => move(VIEW, size, current, event.clientX - from.x, event.clientY - from.y))
  }
  const wheel = (event: WheelEvent<HTMLDivElement>) => zoomTo(zoom - event.deltaY / 500)

  const picture = {
    backgroundImage: `url(${url})`,
    backgroundRepeat: 'no-repeat',
  }

  return (
    <div className="flex flex-wrap items-start gap-5">
      <div
        role="img"
        aria-label={t('page_models.avatar_crop_area')}
        onPointerDown={down}
        onPointerMove={moved}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onWheel={wheel}
        className="relative shrink-0 cursor-grab touch-none overflow-hidden rounded-[14px] bg-fill select-none active:cursor-grabbing"
        style={{ width: VIEW, height: VIEW }}
      >
        <img
          src={url}
          alt=""
          draggable={false}
          className="pointer-events-none absolute max-w-none"
          style={{
            left: at.x,
            top: at.y,
            width: size.width * at.scale,
            height: size.height * at.scale,
          }}
        />
        {/* The round frame: what lies outside it is dimmed. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-pill shadow-[0_0_0_200px_rgb(0_0_0/0.5)] outline-2 outline-white"
        />
      </div>
      <div className="flex min-w-40 flex-1 flex-col gap-4">
        <div className="flex items-end gap-3">
          {PREVIEW_SIZES.map((side) => {
            const ratio = side / VIEW
            return (
              <span
                key={side}
                aria-hidden
                className="shrink-0 rounded-pill bg-fill"
                style={{
                  ...picture,
                  width: side,
                  height: side,
                  backgroundSize: `${size.width * at.scale * ratio}px ${size.height * at.scale * ratio}px`,
                  backgroundPosition: `${at.x * ratio}px ${at.y * ratio}px`,
                }}
              />
            )
          })}
        </div>
        <SliderField
          label={t('page_models.avatar_zoom')}
          value={zoom}
          onValueChange={zoomTo}
          min={1}
          max={MAX_ZOOM}
          step={0.1}
        />
        <p className="m-0 text-xs text-muted">{t('page_models.avatar_hint')}</p>
      </div>
    </div>
  )
}

/** Crops the picture at `path` (open while it is set) and saves it with `onSave`. */
export function AvatarDialog({
  path,
  onClose,
  onSave,
}: {
  path: string | null
  onClose: () => void
  onSave: (path: string, crop: AvatarCrop) => Promise<boolean>
}) {
  const { t } = useTranslation()
  const preview = usePreview(path)
  const crop = useRef<AvatarCrop | null>(null)
  const [saving, setSaving] = useState(false)

  const save = async () => {
    if (!path || !crop.current) return
    setSaving(true)
    try {
      if (await onSave(path, crop.current)) onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={path !== null}
      onOpenChange={(open) => !open && onClose()}
      title={t('page_models.avatar_title')}
      className="w-[min(34rem,calc(100vw-2rem))]!"
      footer={
        <>
          <DialogClose render={<Button />}>{t('ui.cancel')}</DialogClose>
          <Button variant="primary" disabled={!preview.data || saving} onClick={() => void save()}>
            {t('page_models.avatar_use')}
          </Button>
        </>
      }
    >
      {preview.error ? (
        <p role="alert" className="m-0 text-[13px] break-words text-danger-text">
          {apiErrorMessage(t, preview.error)}
        </p>
      ) : preview.data ? (
        <Cropper
          key={preview.data.url}
          url={preview.data.url}
          size={preview.data.size}
          onCrop={(value) => {
            crop.current = value
          }}
        />
      ) : (
        <div aria-busy className="rounded-[14px] bg-fill" style={{ width: VIEW, height: VIEW }} />
      )}
    </Dialog>
  )
}
