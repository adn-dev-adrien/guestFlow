/**
 * Preload that logs the query plan of every distinct SELECT / WITH statement prepared in the process
 * (specs/tech/owner-read-views.md rule 9):
 *
 *   GUESTFLOW_PLAN_LOG=/tmp/plans.jsonl NODE_OPTIONS="--require $PWD/scripts/query-plan-log.cjs" npm test
 *
 * One JSON line `{ sql, plan }` per statement text; `plan` is the `EXPLAIN QUERY PLAN` details joined by newlines, run with
 * every parameter bound to NULL (null when SQLite refuses). Without `GUESTFLOW_PLAN_LOG` it does nothing; child processes of a test run read it as `GUESTFLOW_TEST_PLAN_LOG`.
 * `query-plan-compare.cjs` compares the logs of two runs.
 */
const fs = require('fs');
const path = require('path');

// The test runner strips every GUESTFLOW_* variable but GUESTFLOW_TEST_* from the environment its child processes get: the path travels under that name.
const file = process.env.GUESTFLOW_PLAN_LOG || process.env.GUESTFLOW_TEST_PLAN_LOG;
if (file) {
  process.env.GUESTFLOW_TEST_PLAN_LOG = file;
  const Database = require(require.resolve('better-sqlite3', { paths: [process.cwd(), path.join(__dirname, '..')] }));
  const prepare = Database.prototype.prepare;
  const seen = new Set();

  const nullParams = (sql) => {
    const bare = sql.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\n]*|\/\*[\s\S]*?\*\//g, '');
    const named = [...bare.matchAll(/[@:$]([A-Za-z_]\w*)/g)].map((m) => m[1]);
    if (named.length) return [Object.fromEntries(named.map((n) => [n, null]))];
    return [...(bare.match(/\?\d*/g) || [])].map(() => null);
  };

  const planOf = (db, sql) => {
    try {
      return prepare.call(db, `EXPLAIN QUERY PLAN ${sql}`).all(...nullParams(sql)).map((r) => r.detail).join('\n');
    } catch {
      return null;
    }
  };

  Database.prototype.prepare = function prepareAndLogPlan(sql, ...rest) {
    const statement = prepare.call(this, sql, ...rest);
    if (typeof sql === 'string' && /^\s*(?:SELECT|WITH)\b/i.test(sql) && !seen.has(sql)) {
      seen.add(sql);
      fs.appendFileSync(file, `${JSON.stringify({ sql, plan: planOf(this, sql) })}\n`);
    }
    return statement;
  };
}
