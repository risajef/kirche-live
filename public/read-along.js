export function readingRate(setting, pending) {
  if (setting !== 'auto') return Number(setting);
  return Math.min(1.5, 1 + Math.max(0, pending - 1) * 0.1);
}
