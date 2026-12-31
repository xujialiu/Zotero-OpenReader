import { pcm16ToWav } from '../../../../src/core/wav';

export async function probeWav() {
  return new Uint8Array(await pcm16ToWav(new Uint8Array(32).fill(1), 16000).arrayBuffer());
}
