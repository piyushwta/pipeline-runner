/**
 * QuickBite, a pretend food delivery website. It is NOT part of the product.
 *
 * It plays everyone outside Pipeline Runner: the website that sends the "order
 * placed" event, and the payment, kitchen and rider companies whose APIs the
 * pipeline calls. State lives in memory and disappears on restart.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = Number(process.env.PORT ?? 4000);
const WEBHOOK_URL = process.env.WEBHOOK_URL ?? 'http://localhost:3000/api/hooks/quickbite-demo-orders';
const RUNNER_URL = process.env.RUNNER_URL ?? 'http://localhost:3000';
const INBOX_URL = process.env.INBOX_URL ?? 'http://localhost:8025';
const MAX_ORDERS = 100;
/** Order numbers can repeat after a restart. This keeps their events apart. */
const STARTED_AT = Date.now();

interface Order {
  id: string;
  runId: string | null;
  log: { at: string; text: string }[];
}

const orders = new Map<string, Order>();
/** Answers already given, by idempotency key. */
const answers = new Map<string, Reply>();
const riderCalls = new Map<string, number>();
let lastOrderNumber = randomInt(1_000, 9_000);

interface Reply {
  status: number;
  body: object;
}
type Handler = (body: Record<string, any>) => Promise<Reply>;

const ok = (body: object): Reply => ({ status: 200, body });
const fail = (status: number, error: string): Reply => ({ status, body: { error } });

function note(orderId: string, text: string): void {
  orders.get(orderId)?.log.push({ at: new Date().toISOString(), text });
}

const routes: Record<string, Handler> = {
  /** The website: the customer pressed "Place order". */
  'POST /api/orders': async ({ item, price, name, email, card, riders }) => {
    const id = `QB-${++lastOrderNumber}`;
    const order: Order = { id, runId: null, log: [] };
    orders.set(id, order);
    if (orders.size > MAX_ORDERS) orders.delete(orders.keys().next().value!);
    note(id, 'Website: order received, sending the event to Pipeline Runner');

    const response = await fetch(WEBHOOK_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': `${id}-${STARTED_AT}` },
      body: JSON.stringify({
        orderId: id,
        items: [item],
        total: price,
        card,
        riders,
        customer: { name, email, address: '12 MG Road' },
      }),
    });
    if (!response.ok) {
      note(id, `Website: Pipeline Runner answered ${response.status}`);
      return fail(502, `Pipeline Runner answered ${response.status}`);
    }
    order.runId = ((await response.json()) as { runId: string }).runId;
    return ok({ id });
  },

  'POST /api/payments': async ({ orderId, amount, card }) => {
    await sleep(1_500);
    if (card === 'declined') {
      note(orderId, 'Payment company: card declined');
      return fail(402, 'The bank declined the card');
    }
    note(orderId, `Payment company: took Rs ${amount}`);
    return ok({ paymentId: `pay_${randomInt(100_000, 999_999)}` });
  },

  'POST /api/kitchen/tickets': async ({ orderId, items }) => {
    await sleep(2_500);
    note(orderId, `Restaurant: started cooking ${[items].flat().join(', ')}`);
    return ok({ ticketId: `kitchen_${randomInt(100, 999)}`, readyInMinutes: randomInt(10, 25) });
  },

  'POST /api/riders/bookings': async ({ orderId, riders }) => {
    await sleep(1_500);
    const call = (riderCalls.get(orderId) ?? 0) + 1;
    riderCalls.set(orderId, call);
    if (riders === 'none' || (riders === 'busy' && call === 1)) {
      note(orderId, 'Rider company: everyone is busy');
      return fail(503, 'All riders are busy');
    }
    const rider = ['Imran', 'Sunita', 'Joseph', 'Kavya'][randomInt(4)]!;
    note(orderId, `Rider company: booked ${rider}`);
    return ok({ rider });
  },
};

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const { pathname } = new URL(req.url ?? '/', 'http://shop');
  const send = ({ status, body }: Reply) =>
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));

  if (req.method === 'GET' && pathname === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(await readFile(new URL('./index.html', import.meta.url)));
    return;
  }
  if (req.method === 'GET' && pathname.startsWith('/api/orders/')) {
    const order = orders.get(pathname.slice('/api/orders/'.length));
    const links = { runUrl: `${RUNNER_URL}/runs/${order?.runId}`, inboxUrl: INBOX_URL };
    return void send(order ? ok({ ...order, ...links }) : fail(404, 'Order not found'));
  }

  const route = routes[`${req.method} ${pathname}`];
  if (!route) return void send(fail(404, 'Not found'));

  // Like real payment APIs: the same key gets the same answer and is not processed again.
  const key = req.headers['idempotency-key'];
  const earlier = typeof key === 'string' ? answers.get(key) : undefined;
  if (earlier) return void send(earlier);
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk);
  const reply = await route(JSON.parse(Buffer.concat(chunks).toString() || '{}'));
  if (typeof key === 'string' && reply.status < 500) answers.set(key, reply);
  send(reply);
}

const server = createServer((req, res) => {
  handle(req, res).catch((error: Error) => {
    console.error(error);
    if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'The demo shop failed. Is Pipeline Runner up?' }));
  });
});
server.listen(PORT, () => console.log(`QuickBite demo on http://localhost:${PORT}`));
process.on('SIGTERM', () => process.exit(0));
