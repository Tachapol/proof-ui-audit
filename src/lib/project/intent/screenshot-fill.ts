import type { Page } from 'playwright';
import type { CaptureViewport } from './contract';

export interface PaintRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface FillRegion {
  box: PaintRect;
  interior: PaintRect;
  exclusions: PaintRect[];
  textBounds: PaintRect[];
  boxArea: number;
}

export function checkScreenshotFill(page: Page, png: Buffer, reference: Buffer, viewport: CaptureViewport,
  region: FillRegion, color: string, textColor: string,
) {
  const channels = (hex: string) => [1, 3, 5].map(offset => Number.parseInt(hex.slice(offset, offset + 2), 16));
  const rgb = channels(color);
  const textRgb = channels(textColor);
  return page.evaluate(async ({ encoded, comparison, viewport, region, rgb, textRgb }) => {
    const { box, interior, exclusions, textBounds, boxArea } = region;
    const left = Math.floor(box.left);
    const top = Math.floor(box.top);
    const width = Math.ceil(box.right) - left;
    const height = Math.ceil(box.bottom) - top;

    // Compare the full CTA box at native scale, including text and the margins
    // excluded from the solid-fill calculation. Nothing is attached to the page.
    const context = new OffscreenCanvas(width, height).getContext('2d', { colorSpace: 'srgb' });
    if (!context) throw new Error('No screenshot pixel reader');
    const readPixels = async (image: string) => {
      const bytes = Uint8Array.from(atob(image), character => character.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      try {
        if (bitmap.width !== viewport.width || bitmap.height !== viewport.height) return null;
        context.clearRect(0, 0, width, height);
        context.drawImage(bitmap, -left, -top);
        return context.getImageData(0, 0, width, height).data;
      } finally {
        bitmap.close();
      }
    };

    const pixels = await readPixels(encoded);
    if (!pixels) return 'viewport_mismatch';
    const [red, green, blue] = rgb;
    const contrast = textRgb.map((channel, i) => channel - rgb[i]);
    const strongestChannel = contrast.reduce((best, value, i) => Math.abs(value) > Math.abs(contrast[best]) ? i : best, 0);
    const matchesText = (index: number) => {
      // A glyph can blend with the DOM fill. Agreement between both frames
      // is required independently of this color allowance.
      if (contrast[strongestChannel] === 0) return false;
      const alpha = (pixels[index + strongestChannel] - rgb[strongestChannel]) / contrast[strongestChannel];
      return alpha >= 0 && alpha <= 1 && rgb.every((channel, i) =>
        Math.abs(pixels[index + i] - (channel + alpha * contrast[i])) <= 2);
    };
    let checkedPixels = 0;
    for (let y = Math.ceil(interior.top); y < Math.floor(interior.bottom); y++) {
      for (let x = Math.ceil(interior.left); x < Math.floor(interior.right); x++) {
        const intersects = (rect: PaintRect) => x < rect.right && x + 1 > rect.left && y < rect.bottom && y + 1 > rect.top;
        if (exclusions.some(intersects)) continue;
        const index = ((y - top) * width + x - left) * 4;
        if (pixels[index + 3] !== 255) return 'fill_mismatch';
        if (pixels[index] === red && pixels[index + 1] === green && pixels[index + 2] === blue) checkedPixels++;
        else if (!textBounds.some(intersects) || !matchesText(index)) return 'fill_mismatch';
      }
    }
    if (checkedPixels < boxArea / 4) return 'insufficient_fill';

    const comparisonPixels = await readPixels(comparison);
    if (!comparisonPixels) return 'viewport_mismatch';
    return pixels.every((channel, index) => channel === comparisonPixels[index]) ? 'match' : 'frame_mismatch';
  }, { encoded: png.toString('base64'), comparison: reference.toString('base64'), viewport, region, rgb, textRgb });
}
