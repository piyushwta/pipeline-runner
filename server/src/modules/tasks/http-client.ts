import { lookup } from 'node:dns';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { Agent, fetch, type RequestInit, type Response } from 'undici';
import { PermanentError } from './errors.ts';

export type HttpClient = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Customers choose the URLs that HTTP tasks call, and the worker sits next to
 * our databases. This client therefore refuses every address that is not on the
 * public internet, except hosts the operator listed.
 *
 * It checks the address at the moment of connecting. Checking the name first
 * would let a DNS server answer differently the second time.
 */
export function createHttpClient(allowedPrivateHosts: string[]): HttpClient {
  const allowed = new Set(allowedPrivateHosts);

  const checkedLookup: LookupFunction = (hostname, options, callback) => {
    lookup(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) return callback(error, '', 4);
      const forbidden = !allowed.has(hostname) && addresses.some(({ address }) => isPrivateAddress(address));
      if (forbidden || !addresses[0]) return callback(privateHostError(hostname), '', 4);
      if (options.all) callback(null, addresses);
      else callback(null, addresses[0].address, addresses[0].family);
    });
  };

  // The task's own timeout is the only time limit.
  const dispatcher = new Agent({ headersTimeout: 0, bodyTimeout: 0, connect: { lookup: checkedLookup } });

  return async (url, init) => {
    // A literal IP address never reaches the lookup above.
    const hostname = new URL(url).hostname.replace(/^\[|\]$/g, '');
    if (isIP(hostname) && !allowed.has(hostname) && isPrivateAddress(hostname)) throw privateHostError(hostname);
    // A redirect could point back at an internal address, so none are followed.
    return fetch(url, { ...init, dispatcher, redirect: 'manual' });
  };
}

const privateHostError = (hostname: string) =>
  new PermanentError(`${hostname} is an internal address, which HTTP tasks may not call`);

// BlockList also applies the IPv4 rules to addresses like ::ffff:127.0.0.1.
const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 96], // unspecified, loopback and IPv4-compatible
  ['64:ff9b::', 96], // IPv4 through NAT64
  ['2002::', 16], // IPv4 through 6to4
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv6');
}

export function isPrivateAddress(address: string): boolean {
  return blocked.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4');
}
