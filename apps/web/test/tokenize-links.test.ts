import { test } from "node:test";
import assert from "node:assert/strict";
import { galleryLinks, isGalleryLink, isOwnSiteLink } from "../src/lib/tokenize/links.ts";

test("photo and video pages go to the gallery, other pages do not", () => {
  for (const u of [
    "https://www.youtube.com/watch?v=abc",
    "https://youtu.be/abc",
    "https://www.instagram.com/p/example",
    "https://example.org/files/photo1.JPG",
    "https://www.facebook.com/greencoast/photos/123",
    "https://m.facebook.com/watch/?v=1",
    "https://vimeo.com/123",
  ]) assert.equal(isGalleryLink(u), true, u);
  for (const u of [
    "https://www.facebook.com/example/posts/1",
    "https://greencoast.org/plan",
    "https://drive.google.com/file/d/1x9",
    "http://example.org/photo.jpg",
    "https://notyoutube.com.evil.example/watch",
    "javascript:alert(1)//.jpg",
    "not a link",
  ]) assert.equal(isGalleryLink(u), false, u);
});

test("the gallery takes at most five links, in the order given", () => {
  const links = Array.from({ length: 8 }, (_, i) => `https://example.org/${i}.png`);
  assert.deepEqual(galleryLinks(links), links.slice(0, 5));
  assert.deepEqual(galleryLinks(["https://a.org/report", "https://youtu.be/x"]), ["https://youtu.be/x"]);
});

test("pictures from Regen Bazaar's own sites are never a photo of the work", () => {
  for (const u of ["https://www.regenbazaar.com/assets/og-card-v2.jpg", "https://regenbazaar.com/x.png", "https://app.regenbazaar.com/a.webp"]) {
    assert.equal(isOwnSiteLink(u), true, u);
    assert.equal(isGalleryLink(u), false, u);
  }
  for (const u of ["https://notregenbazaar.com/a.jpg", "https://regenbazaar.com.evil.example/a.jpg", "not a url"]) assert.equal(isOwnSiteLink(u), false, u);
});
