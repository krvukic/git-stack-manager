/**
 * Which binary files a viewer can draw, and how their bytes reach the viewer.
 *
 * `git diff` prints only "Binary files … differ" for an image, so the changes overlay has to
 * fetch the blobs itself to show anything. The overlay runs in a webview with no filesystem
 * access and no HTTP server behind it, so the bytes travel inline as a `data:` URI. A `data:`
 * URI is the one transport that both hosts can serve, so the shape is defined here and not
 * beside either host.
 *
 * `imageMediaType` takes the type from the path and does not inspect the bytes. A preview
 * that guessed wrong on a truncated header would draw a broken image in place of the note,
 * which reads clearly. git already tracks these paths by extension elsewhere.
 */

/** Formats that a Chromium webview can draw without a decoder from this project. */
const IMAGE_MEDIA_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
};

/**
 * How large a blob may be before the note replaces the picture.
 *
 * A `data:` URI is base64, so it is a third larger than the file, and it crosses the bridge
 * as one string that cannot be streamed. Four mebibytes covers the icons and screenshots that
 * a repository holds. A video or a design source is well above the limit, and is not worth
 * stalling the overlay for.
 */
export const PREVIEW_BYTE_LIMIT = 4 * 1024 * 1024;

/** The media type for a path, or null when nothing here can draw it. */
export function imageMediaType(filePath: string): string | null {
  const dot = filePath.lastIndexOf(".");
  if (dot < 0) {
    return null;
  }
  return IMAGE_MEDIA_TYPES[filePath.slice(dot).toLowerCase()] ?? null;
}

/** One version of an image, ready for an `<img>` element. */
export type ImageSide = {
  /** `data:<mediaType>;base64,…`, the value for the element's `src`. */
  dataUri: string;
  /** Size of the blob itself, which the caption prints beside the picture. */
  bytes: number;
};

/**
 * Both versions of one image in a commit.
 *
 * A side is null when the commit has no such file: an addition has no `before`, and a
 * deletion has no `after`. The side is null and not an empty string, so the viewer draws one
 * picture, and not one picture beside one broken element.
 */
export type ImagePreview = {
  mediaType: string;
  before: ImageSide | null;
  after: ImageSide | null;
};

export function toDataUri(mediaType: string, blob: Buffer): string {
  return `data:${mediaType};base64,${blob.toString("base64")}`;
}
