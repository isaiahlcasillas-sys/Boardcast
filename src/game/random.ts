// crypto.randomUUID and crypto.subtle do not exist on plain-HTTP LAN pages; getRandomValues does.
export type Rng = (max: number) => number;

/** Unbiased integer in [0, max). */
export const randomInt: Rng = (max) => {
  const limit = Math.floor(2 ** 32 / max) * max;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf); while (buf[0] >= limit);
  return buf[0] % max;
};

export function shuffled<T>(items: readonly T[], rng: Rng = randomInt): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const randomText = (bytes: number) =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
export const newId = () => randomText(12);
export const newToken = () => randomText(32);
