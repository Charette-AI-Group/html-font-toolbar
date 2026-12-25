'use strict';

// Tests for the retry in scripts/updateDownloadCount.js. Nothing here reaches
// the network or waits: fetch and the pause between attempts are stand-ins.
// Run with: node --test "tests/*.test.js"

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { readStats, RETRY_PAUSES } = require('../scripts/updateDownloadCount.js');

const STATS = { 'html-font-toolbar': { downloads: 97 } };
const ok = () => new Response(JSON.stringify(STATS), { status: 200 });
const status = (code) => () => new Response('', { status: code });
const cutShort = () => new Response('{"html-font-toolbar": {"downl', { status: 200 });
const dropped = () => { throw new TypeError('fetch failed'); };

const realFetch = globalThis.fetch;
const realLog = console.log;
let calls;
let waits;
const wait = async (seconds) => { waits.push(seconds); };

// Answers each request with the next reply; the last one repeats
function serve(...replies) {
    globalThis.fetch = async () => {
        const reply = replies[Math.min(calls, replies.length - 1)];
        calls += 1;
        return reply();
    };
}

beforeEach(() => { calls = 0; waits = []; console.log = () => {}; });
afterEach(() => { globalThis.fetch = realFetch; console.log = realLog; });

test('a good answer is used at once', async () => {
    serve(ok);
    assert.deepEqual(await readStats(wait), STATS);
    assert.equal(calls, 1);
    assert.deepEqual(waits, []);
});

test('a passing failure is retried, whatever kind it is', async () => {
    for (const failure of [status(503), status(429), dropped, cutShort]) {
        calls = 0;
        waits = [];
        serve(failure, ok);
        assert.deepEqual(await readStats(wait), STATS);
        assert.equal(calls, 2);
        assert.deepEqual(waits, RETRY_PAUSES.slice(0, 1));
    }
});

test('the last attempt still counts', async () => {
    serve(...RETRY_PAUSES.map(() => status(503)), ok);
    assert.deepEqual(await readStats(wait), STATS);
    assert.deepEqual(waits, RETRY_PAUSES);
});

test('an outage that lasts fails the run, and says why', async () => {
    serve(status(503));
    await assert.rejects(readStats(wait), /^Error: stats file returned 503 \(after 4 attempts\)$/);
    assert.equal(calls, 4);
});

test('a wrong address fails at once', async () => {
    serve(status(404));
    await assert.rejects(readStats(wait), /^Error: stats file returned 404$/);
    assert.equal(calls, 1);
});
