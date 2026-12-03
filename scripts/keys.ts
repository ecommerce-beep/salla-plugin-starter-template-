/**
 *   npm run keys:generate   -> prints a new random 32-byte key (base64)
 *   npm run keys:rotate     -> re-encrypts every stored credential with the ACTIVE key
 *
 * Rotation procedure:
 *   1. TOKEN_ENCRYPTION_KEYS="k1:<old>,k2:<new>"  and  TOKEN_ENCRYPTION_ACTIVE_KEY_ID=k2
 *   2. deploy; npm run keys:rotate
 *   3. npm run doctor (no credentials on old keys) -> remove k1 from TOKEN_ENCRYPTION_KEYS
 */
import "./lib/load-env";
import { generateEncryptionKey } from "@/server/security/encryption";

async function rotate() {
  const { getContainer } = await import("@/server/container");
  const { disconnectDb } = await import("@/server/db/client");
  const c = getContainer();
  const enc = c.encryptor;
  let rotated = 0;
  try {
    const stale = await c.db.oAuthCredential.findMany({ where: { encryptionKeyId: { not: enc.activeKeyId } }, select: { id: true } });
    for (const { id } of stale) {
      // Row lock so a concurrent refresh can't interleave with the re-encryption.
      await c.db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "oauth_credentials" WHERE id = ${id}::uuid FOR UPDATE`;
        const cred = await tx.oAuthCredential.findUniqueOrThrow({ where: { id } });
        const m = cred.merchantId;
        const access = enc.decrypt(cred.accessTokenEncrypted, `merchant:${m}:access_token`);
        const refresh = cred.refreshTokenEncrypted ? enc.decrypt(cred.refreshTokenEncrypted, `merchant:${m}:refresh_token`) : null;
        await tx.oAuthCredential.update({
          where: { id },
          data: {
            accessTokenEncrypted: enc.encrypt(access, `merchant:${m}:access_token`),
            refreshTokenEncrypted: refresh ? enc.encrypt(refresh, `merchant:${m}:refresh_token`) : null,
            encryptionKeyId: enc.activeKeyId,
          },
        });
      });
      rotated++;
    }
    console.log(`Re-encrypted ${rotated} credential(s) with key "${enc.activeKeyId}".`);
  } finally {
    await disconnectDb();
  }
}

const cmd = process.argv[2];
if (cmd === "generate") {
  console.log(generateEncryptionKey());
} else if (cmd === "rotate") {
  rotate().catch((e) => {
    console.error("Rotation failed:", e instanceof Error ? e.message : e);
    process.exitCode = 1;
  });
} else {
  console.error("Usage: tsx scripts/keys.ts <generate|rotate>");
  process.exitCode = 1;
}
