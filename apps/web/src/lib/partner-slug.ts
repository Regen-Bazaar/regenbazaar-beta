// The address of a partner's public page, /partners/<slug>. Pure: the admin's sheet and the server use the same rule.
const RESERVED = ["apply", "join", "new"];

export function slugOf(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "");
}

export function slugError(slug: string): string | null {
  if (slug.length < 2 || slug.length > 80 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) return "the page address takes small Latin letters, digits and hyphens";
  if (RESERVED.includes(slug)) return "this page address is taken by the site. Choose another.";
  return null;
}
