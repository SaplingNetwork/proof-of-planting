/**
 * Desk-side ed25519 signature check for capture packages, on node:crypto.
 *
 * A Solana wallet address is the base58 encoding of its 32-byte ed25519
 * public key, and wallets return 64-byte signatures, also base58 here. Node
 * takes a raw ed25519 key only wrapped in SPKI DER, so the fixed 12-byte
 * prefix is added.
 */

import { createPublicKey, verify } from "node:crypto";

import type { SignatureVerifier } from "./capture.ts";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const INDEX = new Map([...ALPHABET].map((c, i) => [c, i]));

export function base58Decode(s: string): Uint8Array {
  let n = 0n;
  for (const c of s) {
    const v = INDEX.get(c);
    if (v === undefined) throw new Error(`not base58: ${JSON.stringify(c)}`);
    n = n * 58n + BigInt(v);
  }
  const out: number[] = [];
  while (n > 0n) {
    out.push(Number(n % 256n));
    n /= 256n;
  }
  for (const c of s) {
    if (c !== "1") break;
    out.push(0);
  }
  return new Uint8Array(out.reverse());
}

export function base58Encode(b: Uint8Array): string {
  let n = 0n;
  for (const x of b) n = n * 256n + BigInt(x);
  let s = "";
  while (n > 0n) {
    s = ALPHABET[Number(n % 58n)] + s;
    n /= 58n;
  }
  for (const x of b) {
    if (x !== 0) break;
    s = "1" + s;
  }
  return s;
}

const SPKI_ED25519_PREFIX = Uint8Array.from([0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00]);

/** The same check without a promise, for code that reads synchronously (src/beta-applications.ts). */
export function verifyEd25519Sync(wallet: string, message: Uint8Array, signature: string): boolean {
  const key = base58Decode(wallet);
  const sig = base58Decode(signature);
  if (key.length !== 32 || sig.length !== 64) return false;
  const der = new Uint8Array(SPKI_ED25519_PREFIX.length + 32);
  der.set(SPKI_ED25519_PREFIX);
  der.set(key, SPKI_ED25519_PREFIX.length);
  const pub = createPublicKey({ key: Buffer.from(der), format: "der", type: "spki" });
  return verify(null, message, pub, sig);
}

export const verifyEd25519: SignatureVerifier = async (wallet, message, signature) => verifyEd25519Sync(wallet, message, signature);
