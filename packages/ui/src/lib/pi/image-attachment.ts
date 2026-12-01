import type { ImageContent } from "@pialo/contracts"
import {
  ACCEPTED_IMAGE_TYPES,
  IMAGE_MAX_BASE64_BYTES,
  REQUEST_IMAGE_BASE64_BUDGET,
} from "@pialo/contracts"

const MAX_DIMENSION = 1568
const QUALITY_LADDER = [0.86, 0.72, 0.6, 0.48, 0.36]

export interface PreparedImage extends ImageContent {
  width: number
  height: number
  bytes: number
}

export class PiImageBudgetError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "PiImageBudgetError"
  }
}

const accepted = new Set<string>(ACCEPTED_IMAGE_TYPES)

const base64Bytes = (value: string): number => Math.floor((value.length * 3) / 4)

const blobToBase64 = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => {
    const result = String(reader.result ?? "")
    resolve(result.slice(result.indexOf(",") + 1))
  }
  reader.onerror = () => reject(reader.error ?? new Error("Could not read the image"))
  reader.readAsDataURL(blob)
})

const loadBitmap = async (file: Blob): Promise<ImageBitmap> => {
  if (typeof createImageBitmap !== "function") {
    throw new PiImageBudgetError("This browser cannot resize images")
  }
  return createImageBitmap(file)
}

const encodeBitmap = (bitmap: ImageBitmap, width: number, height: number, quality: number): Promise<Blob | null> => {
  if (typeof OffscreenCanvas === "function") {
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext("2d")
    if (!context) return Promise.resolve(null)
    context.drawImage(bitmap, 0, 0, width, height)
    return canvas.convertToBlob({ type: "image/jpeg", quality })
  }
  if (typeof document === "undefined") return Promise.resolve(null)
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext("2d")
  if (!context) return Promise.resolve(null)
  context.drawImage(bitmap, 0, 0, width, height)
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality))
}

const fitWithin = (width: number, height: number): { width: number; height: number } => {
  if (width <= MAX_DIMENSION && height <= MAX_DIMENSION) return { width, height }
  const scale = Math.min(MAX_DIMENSION / width, MAX_DIMENSION / height)
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

export async function preparePiImage(file: Blob): Promise<PreparedImage> {
  const bitmap = await loadBitmap(file)
  try {
    const target = fitWithin(bitmap.width, bitmap.height)
    const direct = accepted.has(file.type)
      && bitmap.width <= MAX_DIMENSION
      && bitmap.height <= MAX_DIMENSION
      && file.size <= Math.floor((IMAGE_MAX_BASE64_BYTES * 3) / 4)
    if (direct) {
      const data = await blobToBase64(file)
      if (data.length <= IMAGE_MAX_BASE64_BYTES) {
        return {
          type: "image",
          data,
          mimeType: file.type,
          width: bitmap.width,
          height: bitmap.height,
          bytes: base64Bytes(data),
        }
      }
    }
    for (const quality of QUALITY_LADDER) {
      const blob = await encodeBitmap(bitmap, target.width, target.height, quality)
      if (!blob) continue
      const data = await blobToBase64(blob)
      if (data.length <= IMAGE_MAX_BASE64_BYTES) {
        return {
          type: "image",
          data,
          mimeType: "image/jpeg",
          width: target.width,
          height: target.height,
          bytes: base64Bytes(data),
        }
      }
    }
    throw new PiImageBudgetError("The image is too large even after resizing")
  } finally {
    bitmap.close()
  }
}

export function assertPiImageBudget(images: readonly ImageContent[]): void {
  const total = images.reduce((bytes, image) => bytes + image.data.length, 0)
  if (total > REQUEST_IMAGE_BASE64_BUDGET) {
    throw new PiImageBudgetError("The attached images exceed the request budget")
  }
}
