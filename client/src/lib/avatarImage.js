// Author:      Wajid Ali Saleem Chaudhry
// Description: Turns a chosen photo into a small square profile
//              picture in the browser — centre-cropped to 256x256 and
//              re-encoded — so uploads are tiny and never carry the
//              original file's metadata (such as GPS location).

export const AVATAR_SIZE = 256 // px, square
export const MAX_INPUT_BYTES = 10 * 1024 * 1024 // photos straight off a phone
export const ACCEPTED_TYPES = ["image/png", "image/jpeg", "image/webp"]

// Error with a message fit to show the player
export class AvatarError extends Error {
  // Name it so callers can tell it from other failures
  constructor(message) {
    super(message)
    this.name = "AvatarError"
  }
}

// Canvas -> Blob of this type (resolves null if the type is refused)
const canvasBlob = (canvas, type, quality) =>
  new Promise((resolve) => canvas.toBlob(resolve, type, quality))

// A 256x256 WebP (or JPEG where WebP can't be made) of the photo's
// centre; throws AvatarError for the wrong type, a huge file or an
// image the browser can't read
export async function shrinkToSquare(file) {
  if (!ACCEPTED_TYPES.includes(file.type)) {
    throw new AvatarError("Choose a PNG, JPEG or WebP picture.")
  }
  if (file.size > MAX_INPUT_BYTES) {
    throw new AvatarError("That picture is over 10 MB. Choose a smaller one.")
  }
  let bitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new AvatarError("That picture couldn't be read. Try another one.")
  }
  const side = Math.min(bitmap.width, bitmap.height)
  const canvas = document.createElement("canvas")
  canvas.width = AVATAR_SIZE
  canvas.height = AVATAR_SIZE
  canvas
    .getContext("2d")
    .drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      AVATAR_SIZE,
      AVATAR_SIZE,
    )
  bitmap.close?.()
  const webp = await canvasBlob(canvas, "image/webp", 0.85)
  if (webp?.type === "image/webp") return webp
  const jpeg = await canvasBlob(canvas, "image/jpeg", 0.85)
  if (!jpeg) throw new AvatarError("That picture couldn't be prepared.")
  return jpeg
}
