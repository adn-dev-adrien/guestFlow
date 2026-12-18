const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');
const server = require('../shared/moneyExpression');

// The client file is ESM with no import: load it as-is and keep the two implementations in step.
const CLIENT = pathToFileURL(path.join(__dirname, '../../../client/src/utils/arithmetic.js')).href;

const INPUTS = [
  '12,5', '12.5', '100+20', '1 197,00 €', '1 197,00', ' 12 ', '(1+2)*3', '2*(3+4)', '((2))',
  '10/4', '10/0', '0/0', '-5+2', '--3', '+4', '2*-3', '(1+2', '1+2)', '1.2.3', '.', '.5+.5',
  '', '   ', 'abc', '2 ** 3', '1+', '*2', '12€', '1,5+2,5', '1e3',
];

test('client and server money expressions read every input the same way', async () => {
  const client = await import(CLIENT);
  for (const input of INPUTS) {
    assert.deepEqual(server.evaluateArithmetic(input), client.evaluateArithmetic(input), `evaluateArithmetic(${JSON.stringify(input)})`);
    assert.deepEqual(server.normalizeMoneyInput(input), client.normalizeMoneyInput(input), `normalizeMoneyInput(${JSON.stringify(input)})`);
  }
});
