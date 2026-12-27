import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHttpClient, isPrivateAddress } from './http-client.ts';

describe('isPrivateAddress', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.20.0.5', '192.168.1.1', '169.254.169.254', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1'])(
    'blocks %s',
    (address) => expect(isPrivateAddress(address)).toBe(true),
  );
  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111'])('allows %s', (address) =>
    expect(isPrivateAddress(address)).toBe(false),
  );
});

describe('HTTP client', () => {
  let server: Server;
  let port: number;
  beforeAll(async () => {
    server = createServer((_, res) => res.end('ok'));
    await new Promise<void>((resolve) => server.listen(0, resolve));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => server.close());

  it.each(['127.0.0.1', 'localhost', '[::1]', '2130706433'])('refuses to call %s', async (host) => {
    const error: Error = await createHttpClient([])(`http://${host}:${port}/`, {}).then(
      () => expect.fail('The request went through'),
      (e) => e,
    );
    expect(`${error.message} ${(error.cause as Error)?.message}`).toMatch(/internal address/);
  });

  it('calls an internal host the operator allowed', async () => {
    const response = await createHttpClient(['localhost'])(`http://localhost:${port}/`, {});
    expect(await response.text()).toBe('ok');
  });
});
