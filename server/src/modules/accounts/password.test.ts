import { expect, it } from 'vitest';
import { hashPassword, verifyPassword } from './password.ts';

it('accepts only the right password and salts every hash', async () => {
  const [first, second] = await Promise.all([hashPassword('chai-and-dosa'), hashPassword('chai-and-dosa')]);
  expect(first).not.toBe(second);
  expect(await verifyPassword('chai-and-dosa', first)).toBe(true);
  expect(await verifyPassword('chai-and-idli', first)).toBe(false);
  expect(await verifyPassword('chai-and-dosa', undefined)).toBe(false);
});
