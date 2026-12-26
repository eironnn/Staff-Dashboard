import type { MetadataRoute } from 'next';

// Internal staff dashboard: block all crawlers, publish no sitemap.
// (Publish-checklist item adapted: a public marketing site wants
// indexing; a clinic staff system must never appear in search.)
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: '*', disallow: '/' } };
}
