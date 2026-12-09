import { assertEquals, assertNotEquals, assertRejects } from '@std/assert';
import { decryptSecret, encryptSecret, formatApiKeyHint } from '../src/utils/secret-crypto.ts';

const TEST_KEY = 'test-ai-encryption-key-at-least-32-characters-long';

Deno.test('secret-crypto: encrypts and decrypts round-trip with random IV', async () => {
  const plaintext = 'sk-proj-super-secret-api-key-9876';
  const cipher1 = await encryptSecret(plaintext, TEST_KEY);
  const cipher2 = await encryptSecret(plaintext, TEST_KEY);

  assertNotEquals(cipher1, plaintext);
  assertNotEquals(cipher1, cipher2);

  const decrypted1 = await decryptSecret(cipher1, TEST_KEY);
  const decrypted2 = await decryptSecret(cipher2, TEST_KEY);
  assertEquals(decrypted1, plaintext);
  assertEquals(decrypted2, plaintext);
});

Deno.test('secret-crypto: rejects tampered ciphertext or wrong key', async () => {
  const cipher = await encryptSecret('sk-secret-1234', TEST_KEY);
  const tampered = cipher.slice(0, -4) + 'AAAA';

  await assertRejects(() => decryptSecret(tampered, TEST_KEY));
  await assertRejects(() => decryptSecret(cipher, 'different-key-that-is-also-32-chars-long'));
});

Deno.test('secret-crypto: fails cleanly when encryption key is missing', async () => {
  await assertRejects(() => encryptSecret('sk-secret', ''));
});

Deno.test('secret-crypto: formatApiKeyHint masks key leaving only last 4 chars', () => {
  assertEquals(formatApiKeyHint('sk-proj-1234567890abcd'), '...abcd');
  assertEquals(formatApiKeyHint('1234'), '****');
  assertEquals(formatApiKeyHint('  '), undefined);
});
