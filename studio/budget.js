import {byteSize} from './hxm.js';

// Match the paper's final population at 2048 square, with a sublinear area rule
// for other resolutions. Account for the header and per-field byte alignment.
export function targetCount(width, height, rich, bytes, maxCount) {
  const scaled = Math.round(10000 * (width * height / (2048 ** 2)) ** 0.75);
  let lo = Math.min(64, maxCount);
  let hi = Math.min(maxCount, Math.max(lo, scaled));
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (byteSize(mid, rich) <= 0.70 * bytes) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
