// Express response double for controller unit tests: records the status, the JSON or sent body and the headers; every method chains.
function fakeRes() {
  return {
    statusCode: 200,
    body: null,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    send(payload) { this.body = payload; return this; },
    set(name, value) { this.headers[name] = value; return this; },
    setHeader(name, value) { this.headers[name] = value; return this; },
    end() { return this; },
  };
}

module.exports = { fakeRes };
