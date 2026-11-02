"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Decorative thumbnail layered over a fallback tile. If the image fails to load
 * (missing object, expired grant) it removes itself so the tile shows instead of
 * the browser's broken-image glyph.
 */
export function ThumbnailImage({ className, src }: { className?: string; src: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return null;
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      alt=""
      className={cn("absolute inset-0 size-full object-cover", className)}
      onError={() => setFailed(true)}
      src={src}
    />
  );
}
