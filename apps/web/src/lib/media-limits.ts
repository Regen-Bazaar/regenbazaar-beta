// Photo limits in one place. The form, the upload endpoint and every refusal text read these numbers.

export const PHOTO_LIMITS = {
  maxPhotos: 10,
  maxBytes: 15 * 1024 * 1024,
  types: ["image/jpeg", "image/png", "image/heic", "image/webp"] as const,
  typeNames: "JPEG, PNG, HEIC or WebP",
  holdDays: 7, // a photo that was uploaded and never sent is removed after this many days
  rejectedDays: 30, // photos of a rejected impact are removed after this many days
} as const;

export type PhotoType = (typeof PHOTO_LIMITS.types)[number];

export const maxMb = Math.round(PHOTO_LIMITS.maxBytes / (1024 * 1024));

export const PHOTO_TEXT = {
  rule: `Up to ${PHOTO_LIMITS.maxPhotos} photos, ${maxMb} MB each: ${PHOTO_LIMITS.typeNames}. A video goes in as a link.`,
  tooLarge: `the file is larger than ${maxMb} MB`,
  wrongType: `it is not a ${PHOTO_LIMITS.typeNames} photo`,
  tooMany: `an impact takes up to ${PHOTO_LIMITS.maxPhotos} photos`,
  unreadable: "we could not read it as a photo",
} as const;

/** The file type by its first bytes, never by its name or the type the browser claims. */
export function sniffPhotoType(head: Uint8Array): PhotoType | null {
  const b = head;
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  const ascii = (from: number, to: number) => String.fromCharCode(...b.slice(from, to));
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(4, 8) === "ftyp" && ["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"].includes(ascii(8, 12))) return "image/heic";
  return null;
}

/** What the form keeps about an uploaded photo. The file itself stays on the server. */
export interface PhotoRef {
  id: string;
  name: string; // the file's own name, shown to the creator only
  takenAt?: string; // ISO time read from the file
  hasPlace: boolean; // the file carries coordinates
}
