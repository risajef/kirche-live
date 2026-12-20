export function readingRate(setting, pending) {
  if (setting !== 'auto') return Number(setting);
  return Math.min(1.5, 1 + Math.max(0, pending - 1) * 0.1);
}

// Unlike AudioBufferSourceNode, media elements can change tempo independently of pitch.
export function setSpeechRate(player, rate) {
  player.preservesPitch = true;
  if ('webkitPreservesPitch' in player) player.webkitPreservesPitch = true;
  player.playbackRate = rate;
}
