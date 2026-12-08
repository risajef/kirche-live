export const bytesPerSecond = 32_000;
export const maximumRecordingBytes = 4 * 60 * 60 * bytesPerSecond;
export const maximumChunkBytes = 30 * bytesPerSecond;
export const analysisWindowBytes = 20 * 60 * bytesPerSecond;

export function wavHeader(bytes) {
  const header = new DataView(new ArrayBuffer(44));
  for (const [offset, value] of [[0, 'RIFF'], [8, 'WAVEfmt '], [36, 'data']]) {
    for (let i = 0; i < value.length; i++) header.setUint8(offset + i, value.charCodeAt(i));
  }
  header.setUint32(4, 36 + bytes, true);
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, 16000, true);
  header.setUint32(28, bytesPerSecond, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  header.setUint32(40, bytes, true);
  return new Uint8Array(header.buffer);
}
