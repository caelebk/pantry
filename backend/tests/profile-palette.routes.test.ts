import { initMigratedDB } from './helpers/test-db-path.ts';
import { assertEquals } from '@std/assert';
import app from '../src/app.ts';
import { closeDB } from '../src/db/client.ts';

Deno.test('Profile Color Palette Routes - defaults, updates, and validates palette', async () => {
  const db = initMigratedDB();
  db.exec('DELETE FROM auth_rate_limits;');
  try {
    const unique = Date.now();
    const email = `palette_${unique}@pantry.app`;
    const password = 'SecurePassword123!';

    const signupRes = await app.request('/api/v1/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        username: `palette_${unique}`,
        password,
        fullName: 'Palette Tester',
      }),
    });
    assertEquals(signupRes.status, 201);
    const signupBody = await signupRes.json();
    assertEquals(signupBody.data.user.colorPalette, 'ember');
    const accessToken = signupBody.data.accessToken as string;

    const patchRes = await app.request('/api/v1/me/profile', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ colorPalette: 'ocean' }),
    });
    assertEquals(patchRes.status, 200);
    const patchBody = await patchRes.json();
    assertEquals(patchBody.data.user.colorPalette, 'ocean');

    const getRes = await app.request('/api/v1/me/profile', {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    assertEquals(getRes.status, 200);
    const getBody = await getRes.json();
    assertEquals(getBody.data.user.colorPalette, 'ocean');

    const invalidRes = await app.request('/api/v1/me/profile', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ colorPalette: 'neon' }),
    });
    assertEquals(invalidRes.status, 400);

    const loginRes = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    assertEquals(loginRes.status, 200);
    const loginBody = await loginRes.json();
    assertEquals(loginBody.data.user.colorPalette, 'ocean');
  } finally {
    closeDB();
  }
});
