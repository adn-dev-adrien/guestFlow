const { refusal } = require('../refusals');

const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
const positiveInt = (v) => Number.isInteger(v) && v > 0;
const invalid = (key) => refusal(400, 'INVALID_INPUT', key);

module.exports = { isObject, positiveInt, invalid };
