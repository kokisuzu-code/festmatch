import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  createHash,
  timingSafeEqual,
} from "node:crypto";
function key() {
  const value = Buffer.from(
    process.env.CRM_TOKEN_ENCRYPTION_KEY ?? "",
    "base64",
  );
  if (value.length !== 32) throw Error("暗号化キーが未設定です。");
  return value;
}
export function encryptToken(value: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const ciphertext = Buffer.concat([c.update(value, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), ciphertext]
    .map((b) => b.toString("base64url"))
    .join(".");
}
export function decryptToken(value: string) {
  const [iv, tag, ciphertext] = value
    .split(".")
    .map((v) => Buffer.from(v, "base64url"));
  const c = createDecipheriv("aes-256-gcm", key(), iv);
  c.setAuthTag(tag);
  return Buffer.concat([c.update(ciphertext), c.final()]).toString("utf8");
}
export const hashState = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export function validSecret(a: string, b: string) {
  if (!a || !b) return false;
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
