import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const derive = promisify(scrypt);
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const dummyPasswordHash = `${"0".repeat(32)}.${"0".repeat(128)}`;

export function digestToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function newToken() {
  return randomBytes(32).toString("base64url");
}

export function validTokenShape(value: string | undefined | null): value is string {
  return typeof value === "string" && tokenPattern.test(value);
}

export function readBearer(value: string | null) {
  const token = value?.match(/^Bearer ([A-Za-z0-9_-]+)$/i)?.[1];
  return validTokenShape(token) ? token : null;
}

async function derivePassword(password: string, salt: string) {
  return (await derive(password, salt, 64)) as Buffer;
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}.${(await derivePassword(password, salt)).toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string | null) {
  const usable = stored !== null && /^[a-f0-9]{32}\.[a-f0-9]{128}$/.test(stored);
  const [salt, digest] = (usable ? stored : dummyPasswordHash).split(".");
  const matches = timingSafeEqual(await derivePassword(password, salt), Buffer.from(digest, "hex"));
  return usable && matches;
}

export function credentialIsActive(
  credential: { expiresAt: Date; revokedAt: Date | null; userExpiresAt: Date | null },
  now = new Date(),
) {
  return credential.revokedAt === null && credential.expiresAt > now
    && (credential.userExpiresAt === null || credential.userExpiresAt > now);
}
