import { test } from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { openRow, ROUNDS, seal } from "../src/sync/snapshot.js";

test("what is sent to the website opens with the passphrase, the way a browser opens it, and not without", async () => {
  const s = seal({ cash: 5 }, "correct horse battery");
  const open = async (password: string) => {
    const base = await webcrypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
    const key = await webcrypto.subtle.deriveKey({ name: "PBKDF2", salt: Buffer.from(s.salt, "base64"), iterations: ROUNDS, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
    const out = await webcrypto.subtle.decrypt({ name: "AES-GCM", iv: Buffer.from(s.iv, "base64") }, key, Buffer.from(s.data, "base64"));
    return JSON.parse(gunzipSync(Buffer.from(out)).toString());
  };
  assert.deepEqual(await open("correct horse battery"), { cash: 5 });
  await assert.rejects(open("wrong password here"));
});

test("the cloud updater can read back what was sealed", () => {
  const s = seal({ a: [1, 2] }, "user\npassword-long-enough");
  assert.deepEqual(openRow(s, "user\npassword-long-enough"), { a: [1, 2] });
  assert.throws(() => openRow(s, "user\nanother-password"));
});
