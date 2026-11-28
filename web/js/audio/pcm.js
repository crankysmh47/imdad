/**
 * Pure PCM audio conversion and resampling utilities for Nida-Grid voice channel.
 * Target wire format per contracts/v1.md:
 * 16 kHz, mono, signed 16-bit little-endian PCM, no container header, even byte length.
 */

export const TARGET_SAMPLE_RATE = 16000;

/**
 * Downsample or resample mono Float32 PCM from inputRate to outputRate (default 16000 Hz).
 * Uses simple box-averaging anti-aliasing when downsampling by >= 2x, and linear interpolation otherwise.
 * @param {Float32Array} input
 * @param {number} inputRate
 * @param {number} outputRate
 * @returns {Float32Array}
 */
export function resampleMono(input, inputRate, outputRate = TARGET_SAMPLE_RATE) {
  if (!input || input.length === 0) return new Float32Array(0);
  if (!Number.isFinite(inputRate) || inputRate <= 0) {
    throw new RangeError("Invalid input sample rate");
  }
  if (inputRate === outputRate) {
    return new Float32Array(input);
  }
  const ratio = inputRate / outputRate;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const output = new Float32Array(outLength);

  if (ratio >= 2) {
    // Box-filter averaging reduces aliasing before decimation
    for (let i = 0; i < outLength; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(input.length, Math.floor((i + 1) * ratio));
      let sum = 0;
      let count = 0;
      for (let j = start; j < end; j++) {
        sum += input[j];
        count += 1;
      }
      output[i] = count > 0 ? sum / count : 0;
    }
  } else {
    for (let i = 0; i < outLength; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = input[idx] ?? 0;
      const s1 = input[Math.min(idx + 1, input.length - 1)] ?? s0;
      output[i] = s0 + (s1 - s0) * frac;
    }
  }
  return output;
}

/**
 * Encode mono Float32 [-1, 1] samples into signed 16-bit little-endian PCM ArrayBuffer.
 * Always produces an even byte length (2 * samples.length).
 * @param {Float32Array} samples
 * @returns {ArrayBuffer}
 */
export function encodePcm16LE(samples) {
  const len = samples ? samples.length : 0;
  const buffer = new ArrayBuffer(len * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < len; i++) {
    let s = samples[i];
    if (Number.isNaN(s)) s = 0;
    if (s > 1) s = 1;
    else if (s < -1) s = -1;
    const int16 = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
    view.setInt16(i * 2, int16, true);
  }
  return buffer;
}

/**
 * Convenience helper: resample Float32 mono audio to 16 kHz and encode as signed 16-bit LE PCM.
 * @param {Float32Array} input
 * @param {number} inputRate
 * @returns {ArrayBuffer}
 */
export function float32ToPcm16k(input, inputRate) {
  const resampled = resampleMono(input, inputRate, TARGET_SAMPLE_RATE);
  return encodePcm16LE(resampled);
}

/**
 * Decode signed 16-bit little-endian PCM ArrayBuffer into Float32Array in [-1, 1].
 * Truncates any trailing odd byte safely.
 * @param {ArrayBuffer} buffer
 * @returns {Float32Array}
 */
export function decodePcm16LE(buffer) {
  const byteLength = buffer ? buffer.byteLength - (buffer.byteLength % 2) : 0;
  const sampleCount = byteLength / 2;
  const out = new Float32Array(sampleCount);
  if (sampleCount === 0) return out;
  const view = new DataView(buffer, 0, byteLength);
  for (let i = 0; i < sampleCount; i++) {
    const val = view.getInt16(i * 2, true);
    out[i] = val < 0 ? val / 0x8000 : val / 0x7fff;
  }
  return out;
}
