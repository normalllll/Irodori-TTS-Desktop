import { api } from './client'
import type { Schema } from './types'

/** Whose picture: a project (shown by every model trained in it) or a model. A trained
 * model's picture is its project's; only an imported model has one of its own to change. */
export type AvatarOwner = { kind: 'project'; id: string } | { kind: 'lora_model'; id: string }

export type AvatarCrop = Omit<Schema<'SetAvatar'>, 'path'>

function ownerPath(owner: AvatarOwner): string {
  const id = encodeURIComponent(owner.id)
  return owner.kind === 'project' ? `/v1/projects/${id}/avatar` : `/v1/lora-models/${id}/avatar`
}

export const avatarPath = ownerPath

export const setAvatar = (owner: AvatarOwner, path: string, crop: AvatarCrop) =>
  api.put<Schema<'AvatarState'>>(ownerPath(owner), { path, ...crop } satisfies Schema<'SetAvatar'>)

export const removeAvatar = (owner: AvatarOwner) => api.del<Schema<'AvatarState'>>(ownerPath(owner))

/** A picture on this computer, upright and scaled down, to choose the crop from. */
export const imagePreview = (path: string, signal?: AbortSignal) =>
  api.postBlob('/v1/images/preview', { path } satisfies Schema<'AvatarSource'>, signal)

/** The picture files the backend reads. */
export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'bmp']
