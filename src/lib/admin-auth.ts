import crypto from "node:crypto";

export function generateAdminToken(): string {
  return crypto.randomBytes(24).toString("base64url");
}

export function hashAdminToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function verifyAdminToken(
  providedToken: string | null | undefined,
  storedHash: string,
): boolean {
  if (!providedToken) return false;
  const candidateHash = hashAdminToken(providedToken);
  const a = Buffer.from(candidateHash, "hex");
  const b = Buffer.from(storedHash, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
