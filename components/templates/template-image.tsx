"use client";

import { useState } from "react";
import { cn } from "cn";

/**
 * A Modelo's image. Size it with className: w-full in a bubble, a fixed size for
 * a thumbnail. An image that fails to load is hidden: the text beside it still shows.
 */
export function TemplateImage({
  src,
  alt,
  className,
}: {
  src: string;
  alt: string;
  className?: string;
}): React.ReactElement | null {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (failedSrc === src) return null;
  return (
    // A plain img: the source is an object URL or a login-protected route, which next/image cannot optimise.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={() => setFailedSrc(src)}
      className={cn("block max-h-72 max-w-full rounded-md object-cover", className)}
    />
  );
}
