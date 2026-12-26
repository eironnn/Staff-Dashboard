'use client';

import { useCallback, useState } from 'react';

// Phase L: shared photo components. Every photo renders from public/img/…
// (no hotlinking); any missing or failed photo falls back to the
// gradient+initials tile, so a broken file can never ship a broken UI.
// Presentation follows the exact HTML: .avatar = brand-gradient circle,
// .pet = 36px/radius-11 pet-gradient tile, product tile = panel + line.

function initialsOf(name: string): string {
  // Skip honorifics ("Dr. Rafael Alvarez" → "RA", not "DA").
  const parts = name
    .trim()
    .replace(/^(dr|dra)\.\s+/i, '')
    .split(/\s+/)
    .filter(Boolean);
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? parts[parts.length - 1]?.[0] ?? '' : '';
  return (first + last).toUpperCase() || '?';
}

const FALLBACK_GRADIENT = 'var(--grad-brand, linear-gradient(135deg, var(--brand), var(--brand-strong)))';

/**
 * Image-failure state shared by the photo components. `onError` catches
 * failures after hydration; the ref callback catches failures that
 * happened *before* hydration (statically prerendered pages fetch the
 * <img> before React attaches, so the error event is missed — but a
 * failed image is `complete` with `naturalWidth === 0` on mount).
 */
function useFailedImage() {
  const [failed, setFailed] = useState(false);
  const ref = useCallback((img: HTMLImageElement | null) => {
    if (img && img.complete && img.naturalWidth === 0) setFailed(true);
  }, []);
  const onError = useCallback(() => setFailed(true), []);
  return { failed, ref, onError };
}

/**
 * Avatar — user portrait with graceful fallback to gradient + initials.
 * Decorative when `decorative` is set (the name is shown next to it).
 */
export function Avatar({
  src,
  name,
  initials,
  size = 38,
  radius,
  gradient,
  decorative = false,
  className,
}: {
  src?: string;
  name: string;
  /** Explicit initials for the fallback tile; computed from name when absent. */
  initials?: string;
  size?: number;
  radius?: number;
  /** Fallback tile gradient; defaults to the brand gradient. */
  gradient?: string;
  decorative?: boolean;
  className?: string;
}) {
  const { failed, ref, onError } = useFailedImage();
  const r = radius ?? Math.round(size / 2);
  const box = { width: size, height: size, borderRadius: r } as const;
  if (!src || failed) {
    return (
      <span
        aria-hidden={decorative || undefined}
        role={decorative ? undefined : 'img'}
        aria-label={decorative ? undefined : name}
        className={`flex shrink-0 select-none items-center justify-center overflow-hidden font-[850] ${className ?? ''}`}
        style={{
          ...box,
          background: gradient ?? FALLBACK_GRADIENT,
          color: '#fff',
          fontSize: Math.max(10, Math.round(size * 0.3)),
        }}
      >
        {initials ?? initialsOf(name)}
      </span>
    );
  }
  return (
    <img
      src={src}
      alt={decorative ? '' : name}
      aria-hidden={decorative || undefined}
      width={size}
      height={size}
      loading="lazy"
      ref={ref}
      onError={onError}
      className={`shrink-0 object-cover ${className ?? ''}`}
      style={box}
    />
  );
}

/**
 * PetPhoto — pet tile with the PetArt-style tint-fade behind the photo.
 * Falls back to initials on the tint-fade when there is no photo.
 */
export function PetPhoto({
  name,
  photoUrl,
  size = 36,
  radius = 11,
  decorative = false,
  className,
  aspectRatio,
}: {
  name: string;
  photoUrl?: string;
  size?: number;
  radius?: number;
  decorative?: boolean;
  className?: string;
  /** .pet-photo profile tile: full width, aspect-ratio instead of square. */
  aspectRatio?: string;
}) {
  const { failed, ref, onError } = useFailedImage();
  const r = radius;
  const box = aspectRatio
    ? ({ width: '100%', aspectRatio, borderRadius: r } as const)
    : ({ width: size, height: size, borderRadius: r } as const);
  const showImg = photoUrl && !failed;
  return (
    <span
      aria-hidden={decorative || undefined}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : name}
      className={`flex shrink-0 select-none items-center justify-center overflow-hidden ${className ?? ''}`}
      style={{ ...box, background: 'var(--grad-pet, linear-gradient(135deg, var(--brand-soft), var(--brand-soft)))' }}
    >
      {showImg ? (
        <img
          src={photoUrl}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          ref={ref}
          onError={onError}
          className="h-full w-full object-cover"
        />
      ) : (
        <span
          className="font-[850]"
          style={{ color: 'var(--pet-icon, var(--brand-strong))', fontSize: Math.max(10, Math.round(size * 0.34)) }}
        >
          {initialsOf(name)}
        </span>
      )}
    </span>
  );
}

/**
 * ProductPhoto — inventory thumbnail; per-product override first, then
 * the category photo. Falls back to a plain icon tile (children).
 */
export function ProductPhoto({
  photoUrl,
  size = 46,
  radius = 13,
  fallback,
}: {
  photoUrl?: string;
  size?: number;
  radius?: number;
  fallback: React.ReactNode;
}) {
  const { failed, ref, onError } = useFailedImage();
  const showImg = photoUrl && !failed;
  return (
    <span
      aria-hidden="true"
      className="flex shrink-0 select-none items-center justify-center overflow-hidden border border-[var(--line)]"
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        background: 'var(--panel, var(--surface))',
      }}
    >
      {showImg ? (
        <img
          src={photoUrl}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          ref={ref}
          onError={onError}
          className="h-full w-full object-cover"
        />
      ) : (
        fallback
      )}
    </span>
  );
}
