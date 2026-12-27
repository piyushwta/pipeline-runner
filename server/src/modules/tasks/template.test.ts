import { describe, expect, it } from 'vitest';
import { findReferences, renderJson, renderText } from './template.ts';

const data = {
  input: { orderId: 'QB-1', total: 499, customer: { name: 'Asha "AJ" Rao' }, items: ['Dosa', 'Chai'] },
  tasks: { payment: { paymentId: 'pay_9' } },
};

describe('templates', () => {
  it('fills in event data and earlier results', () => {
    expect(renderText('Order {{input.orderId}} paid with {{ tasks.payment.paymentId }}', data)).toBe(
      'Order QB-1 paid with pay_9',
    );
    expect(renderText('First item: {{input.items.0}}', data)).toBe('First item: Dosa');
  });

  it('keeps types in JSON and cannot be broken by quotes in a value', () => {
    const body = '{"amount":"{{input.total}}","note":"For {{input.customer.name}}","items":"{{input.items}}"}';
    expect(JSON.parse(renderJson(body, data))).toEqual({
      amount: 499,
      note: 'For Asha "AJ" Rao',
      items: ['Dosa', 'Chai'],
    });
  });

  it('escapes values for the place they go', () => {
    expect(renderText('/orders/{{input.customer.name}}', data, encodeURIComponent)).toBe(
      '/orders/Asha%20%22AJ%22%20Rao',
    );
  });

  it('fails clearly when a value is missing, and never reads inherited properties', () => {
    expect(() => renderText('{{input.phone}}', data)).toThrow('There is no value for {{input.phone}}');
    expect(() => renderText('{{input.constructor}}', data)).toThrow('There is no value');
  });

  it('finds references and flags malformed ones', () => {
    expect(findReferences('{{input.a}} {{tasks.pay.id}} {{order.id}} {{}}')).toEqual([
      { path: 'input.a', valid: true, taskId: null },
      { path: 'tasks.pay.id', valid: true, taskId: 'pay' },
      { path: 'order.id', valid: false, taskId: null },
      { path: '', valid: false, taskId: null },
    ]);
  });
});
