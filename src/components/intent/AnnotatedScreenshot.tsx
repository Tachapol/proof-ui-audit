'use client';

import type { ApiObservation } from '@/lib/intent-dashboard/types';
import styles from './intent-dashboard.module.css';

interface AnnotatedScreenshotProps {
  src: string;
  alt: string;
  artifact: NonNullable<ApiObservation['artifact']>;
  bounds: { x: number; y: number; width: number; height: number } | null;
  showOverlay?: boolean;
  maxHeightCss?: string;
  onError?: () => void;
}

/**
 * Renders a full, uncropped viewport screenshot inside a shrink-wrapped frame
 * whose box matches the exact rendered <img> bounds across landscape, portrait,
 * and resized viewports so percentage CTA overlays remain pixel-aligned.
 */
export function AnnotatedScreenshot({
  src,
  alt,
  artifact,
  bounds,
  showOverlay = true,
  maxHeightCss = '220px',
  onError,
}: AnnotatedScreenshotProps) {
  return (
    <div className={styles.screenshotFrame}>
      <div className={styles.screenshotInner}>
        <img
          data-testid="cta-screenshot-img"
          src={src}
          alt={alt}
          width={artifact.width}
          height={artifact.height}
          className={styles.screenshotImg}
          style={{ maxHeight: maxHeightCss }}
          onError={onError}
        />
        {showOverlay && bounds && (
          <div
            data-testid="cta-bounding-box"
            data-bounds-x={bounds.x}
            data-bounds-y={bounds.y}
            data-bounds-width={bounds.width}
            data-bounds-height={bounds.height}
            data-artifact-width={artifact.width}
            data-artifact-height={artifact.height}
            className={styles.ctaOverlay}
            aria-hidden="true"
            style={{
              left: `${(bounds.x / artifact.width) * 100}%`,
              top: `${(bounds.y / artifact.height) * 100}%`,
              width: `${(bounds.width / artifact.width) * 100}%`,
              height: `${(bounds.height / artifact.height) * 100}%`,
            }}
          />
        )}
      </div>
    </div>
  );
}
