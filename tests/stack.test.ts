import { describe, expect, it } from 'vitest';
import { parseStack, toExceptions } from '../src/stack';

const inApp = (f: string) => f.startsWith('https://app.acme.com/') && !f.includes('/node_modules/');

describe('parseStack', () => {
  it('reads Chrome stacks, innermost first', () => {
    const stack = [
      "TypeError: Cannot read properties of undefined (reading 'total')",
      '    at render (https://app.acme.com/assets/index-3fa2b1c9.js:10:5)',
      '    at async Cart.load (https://app.acme.com/assets/index-3fa2b1c9.js:42:17)',
      '    at new Store (https://app.acme.com/node_modules/x/index.js:1:1)',
      '    at https://cdn.other.com/lib.js:3:9',
      '    at <anonymous>',
    ].join('\n');
    expect(parseStack(stack, inApp)).toEqual([
      { function: 'render', file: 'https://app.acme.com/assets/index-3fa2b1c9.js', line: 10, column: 5, in_app: true },
      { function: 'Cart.load', file: 'https://app.acme.com/assets/index-3fa2b1c9.js', line: 42, column: 17, in_app: true },
      { function: 'Store', file: 'https://app.acme.com/node_modules/x/index.js', line: 1, column: 1, in_app: false },
      { file: 'https://cdn.other.com/lib.js', line: 3, column: 9, in_app: false },
    ]);
  });

  it('reads Firefox and Safari stacks', () => {
    const stack = ['render@https://app.acme.com/app.js:10:5', 'load/<@https://app.acme.com/app.js:42:17', '@https://app.acme.com/app.js:1:1', ''].join('\n');
    expect(parseStack(stack, inApp).map((f) => [f.function, f.line])).toEqual([
      ['render', 10],
      ['load', 42],
      [undefined, 1],
    ]);
  });
});

describe('toExceptions', () => {
  it('follows causes', () => {
    const err = new Error('save failed', { cause: new TypeError('x is undefined') });
    const ex = toExceptions(err, inApp);
    expect(ex.map((e) => [e.type, e.value])).toEqual([
      ['Error', 'save failed'],
      ['TypeError', 'x is undefined'],
    ]);
  });

  it('reports what is not an Error as text', () => {
    expect(toExceptions('nope', inApp, 'UnhandledRejection')).toEqual([{ type: 'UnhandledRejection', value: 'nope' }]);
    expect(toExceptions({ code: 42 }, inApp)).toEqual([{ type: 'Error', value: '{"code":42}' }]);
  });
});
