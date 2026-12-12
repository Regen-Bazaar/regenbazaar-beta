import type { MetadataRoute } from "next";

// Filtered catalogue URLs (/marketplace?domain=…&sdg=…) multiply into thousands of copies of one page and used up
// crawl budgets; the plain /marketplace stays open and carries the canonical.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/marketplace?", "/api/"] }],
  };
}
