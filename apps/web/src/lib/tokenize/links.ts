// One list of links in the form, two stored fields on the server: every link is checked as proof, and links to
// photo and video pages also go to the gallery (mediaUris). Used by the submit endpoint and by the form's marks.

export const MAX_GALLERY_LINKS = 5;

const IMAGE_FILE = /\.(jpe?g|png|webp|gif|heic|heif|avif|mp4|mov|webm)$/i;
const MEDIA_HOSTS = ["youtube.com", "youtu.be", "vimeo.com", "instagram.com", "tiktok.com", "flickr.com", "flic.kr", "imgur.com", "photos.app.goo.gl", "photos.google.com"];
const FACEBOOK_MEDIA = /^\/(photo|photos|watch|reel|share\/[vr])(\/|$|\.php)|\/(photos|videos)\//i;

/** True for a link to Regen Bazaar's own sites: their pictures (site cards, screenshots) are never a photo of the work. */
export function isOwnSiteLink(raw: string): boolean {
  try {
    const host = new URL(raw).hostname.toLowerCase();
    return host === "regenbazaar.com" || host.endsWith(".regenbazaar.com");
  } catch {
    return false;
  }
}

/** True for a link to a photo or video file, or to a page whose main content is a photo or a video. */
export function isGalleryLink(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || isOwnSiteLink(raw)) return false;
  const host = u.hostname.toLowerCase().replace(/^(www|m|web)\./, "");
  if (IMAGE_FILE.test(u.pathname)) return true;
  if (MEDIA_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return true;
  if (host === "facebook.com" || host === "fb.watch") return host === "fb.watch" || FACEBOOK_MEDIA.test(u.pathname);
  return false;
}

/** The gallery part of a list of proof links, in the order given. */
export function galleryLinks(links: readonly string[]): string[] {
  return links.filter(isGalleryLink).slice(0, MAX_GALLERY_LINKS);
}

/** What the form shows next to a link after the server tried to open it. */
export type LinkState =
  | { state: "checking" }
  | { state: "ok"; date?: string } // opened; a date inside the period when one was found
  | { state: "no_date" } // opened, no date on the page
  | { state: "outside"; date: string; side: "early" | "late" }
  | { state: "closed" } // did not open for our server
  | { state: "unknown" }; // the check itself failed; says nothing about the link
