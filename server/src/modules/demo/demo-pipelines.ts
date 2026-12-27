import type { TaskDefinition } from '../../contract.ts';
import { pipelineInput, type PipelineInput } from '../pipelines/pipeline-input.ts';

const json = (value: unknown) => JSON.stringify(value, null, 2);

/** What must happen after someone orders food. `shopUrl` is the demo shop, which plays the outside companies. */
export function foodOrderPipeline(shopUrl: string): PipelineInput {
  const api = (id: string, name: string, dependsOn: string[], path: string, body: object) => ({
    id,
    name,
    dependsOn,
    maxAttempts: 3,
    timeoutMs: 10_000,
    type: 'http' as const,
    config: { method: 'POST' as const, url: `${shopUrl}${path}`, body: json(body) },
  });
  const email = (id: string, name: string, dependsOn: string[], subject: string, text: string) => ({
    id,
    name,
    dependsOn,
    maxAttempts: 3,
    timeoutMs: 30_000,
    type: 'email' as const,
    config: { to: '{{input.customer.email}}', subject, text },
  });

  const tasks: TaskDefinition[] = [
    api('payment', 'Take payment', [], '/api/payments', {
      orderId: '{{input.orderId}}',
      amount: '{{input.total}}',
      card: '{{input.card}}',
    }),
    api('restaurant', 'Tell restaurant to cook', ['payment'], '/api/kitchen/tickets', {
      orderId: '{{input.orderId}}',
      items: '{{input.items}}',
    }),
    api('rider', 'Book delivery partner', ['payment'], '/api/riders/bookings', {
      orderId: '{{input.orderId}}',
      address: '{{input.customer.address}}',
      riders: '{{input.riders}}',
    }),
    email(
      'receipt',
      'Email receipt',
      ['payment'],
      'Receipt for order {{input.orderId}}',
      'Hi {{input.customer.name}},\n\nWe received Rs {{input.total}} for order {{input.orderId}}.\nPayment reference: {{tasks.payment.paymentId}}\n\nQuickBite',
    ),
    email(
      'on-the-way',
      'Email "food is on the way"',
      ['restaurant', 'rider'],
      'Your order {{input.orderId}} is on the way',
      'Hi {{input.customer.name}},\n\nThe kitchen needs {{tasks.restaurant.readyInMinutes}} minutes. {{tasks.rider.rider}} will then bring your food to {{input.customer.address}}.\n\nQuickBite',
    ),
  ];
  return pipelineInput.parse({
    name: 'Food order placed',
    sampleInput: json({
      orderId: 'QB-1001',
      items: ['Masala dosa', 'Filter coffee'],
      total: 249,
      card: 'valid',
      riders: 'available',
      customer: { name: 'Asha', email: 'asha@example.com', address: '12 MG Road' },
    }),
    tasks,
  });
}

/** A second, smaller example, to show that pipelines are not only about orders. */
export function newCustomerPipeline(): PipelineInput {
  const base = { maxAttempts: 2, timeoutMs: 30_000 };
  const tasks: TaskDefinition[] = [
    {
      ...base,
      id: 'welcome',
      name: 'Email welcome',
      dependsOn: [],
      type: 'email',
      config: { to: '{{input.email}}', subject: 'Welcome, {{input.name}}!', text: 'We are glad you are here.' },
    },
    {
      ...base,
      id: 'wait',
      name: 'Wait a little',
      dependsOn: ['welcome'],
      type: 'simulate',
      config: { durationMs: 5_000, failAttempts: 0 },
    },
    {
      ...base,
      id: 'coupon',
      name: 'Email first coupon',
      dependsOn: ['wait'],
      type: 'email',
      config: { to: '{{input.email}}', subject: 'Your first coupon', text: 'Use HELLO50 on your first order.' },
    },
  ];
  return pipelineInput.parse({
    name: 'New customer signed up',
    sampleInput: json({ name: 'Ravi', email: 'ravi@example.com' }),
    tasks,
  });
}
