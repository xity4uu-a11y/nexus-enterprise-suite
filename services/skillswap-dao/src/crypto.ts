import crypto from "node:crypto";

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

export function sha256Hex(input: string | Uint8Array | Record<string, unknown>): string {
  const hash = crypto.createHash("sha256");
  if (typeof input === "string" || input instanceof Uint8Array) {
    hash.update(input);
  } else {
    hash.update(canonicalJson(input));
  }
  return hash.digest("hex");
}

export function createId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString("hex")}`;
}

export function timingSafeSecretEqual(
  supplied: string | null | undefined,
  expected: string
): boolean {
  if (!supplied || !expected) return false;
  const a = Buffer.from(supplied, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface Ed25519Signer {
  keyId: string;
  publicKeyHex: string;
  sign(message: string): string;
  verify(message: string, signatureHex: string): boolean;
}

export function createEd25519Signer(seedHex?: string): Ed25519Signer {
  let privHex: string;
  let pubHex: string;

  if (seedHex) {
    if (!/^[0-9a-f]{64}$/i.test(seedHex.trim())) {
      throw new Error("SKILLSWAP_LEDGER_SIGNING_KEY must be a 64-character hex Ed25519 seed");
    }
    privHex = seedHex.trim().toLowerCase();
    const privKey = crypto.createPrivateKey({
      key: Buffer.concat([ED25519_PKCS8_PREFIX, Buffer.from(privHex, "hex")]),
      format: "der",
      type: "pkcs8",
    });
    const pubDer = crypto.createPublicKey(privKey).export({ type: "spki", format: "der" }) as Buffer;
    pubHex = pubDer.subarray(pubDer.length - 32).toString("hex");
  } else {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const spki = publicKey.export({ type: "spki", format: "der" }) as Buffer;
    const pkcs8 = privateKey.export({ type: "pkcs8", format: "der" }) as Buffer;
    pubHex = spki.subarray(spki.length - 32).toString("hex");
    privHex = pkcs8.subarray(pkcs8.length - 32).toString("hex");
  }

  const privObj = crypto.createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, Buffer.from(privHex, "hex")]),
    format: "der",
    type: "pkcs8",
  });
  const pubObj = crypto.createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(pubHex, "hex")]),
    format: "der",
    type: "spki",
  });

  const keyId = `ss_key_${sha256Hex(pubHex).slice(0, 12)}`;

  return {
    keyId,
    publicKeyHex: pubHex,
    sign: (message: string) => crypto.sign(null, Buffer.from(message, "utf8"), privObj).toString("hex"),
    verify: (message: string, signatureHex: string) => {
      if (!/^[0-9a-f]{128}$/i.test(signatureHex)) return false;
      try {
        return crypto.verify(
          null,
          Buffer.from(message, "utf8"),
          pubObj,
          Buffer.from(signatureHex, "hex")
        );
      } catch {
        return false;
      }
    },
  };
}
