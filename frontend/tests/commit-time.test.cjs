'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {readCommitTime} = require('../scripts/commit-time.cjs');

test('commit timestamp uses the Git committer epoch at HEAD',()=>{
  let called;
  const actual=readCommitTime('',(command,args)=>{
    called=[command,...args];
    return String(Date.parse('2026-12-31T16:02:03Z')/1000)+'\n';
  });
  assert.deepEqual(called,['git','show','-s','--format=%ct','HEAD']);
  assert.equal(actual,'2027-01-01 00-02-03');
});
test('offline epoch handles leap day without reading the builder clock',()=>{
  assert.equal(readCommitTime(String(Date.parse('2024-02-28T17:08:09Z')/1000),
    ()=>assert.fail('unexpected git lookup')),'2024-02-29 01-08-09');
});
test('missing or malformed metadata never substitutes build time',()=>{
  for (const epoch of ['', '1234567890000', '-1', 'not a date'])
    assert.equal(readCommitTime(epoch,()=>{throw new Error('no Git');}),'');
});
