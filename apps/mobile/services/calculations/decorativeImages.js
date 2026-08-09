/**
 * Heuristic: is this image decorative (safe to hide in reading mode)?
 */

const MIN_CONTENT_PX = 64;

function isDecorativeImage(img, { inReadingRoot = false } = {}) {
  if (!img || typeof img !== 'object') return false;
  const width = Number(img.width) || 0;
  const height = Number(img.height) || 0;
  const alt = String(img.alt || '').trim();
  const src = String(img.src || '').toLowerCase();

  if (src.includes('pixel') || src.includes('tracking') || src.includes('1x1')) {
    return true;
  }
  if (!inReadingRoot && width > 0 && height > 0 && width < MIN_CONTENT_PX && height < MIN_CONTENT_PX) {
    return true;
  }
  if (!alt && !inReadingRoot) return true;
  if (!alt && width > 0 && height > 0 && Math.max(width, height) < MIN_CONTENT_PX) {
    return true;
  }
  return false;
}

function filterDecorativeImages(images, readingRootSelector) {
  const list = Array.isArray(images) ? images : [];
  return list.filter((img) => !isDecorativeImage(img, { inReadingRoot: !!img.inReadingRoot }));
}

module.exports = {
  isDecorativeImage,
  filterDecorativeImages,
  MIN_CONTENT_PX,
};
