'use strict';
const {execFileSync} = require('node:child_process');

function readCommitTime(epoch = process.env.SLC_COMMIT_EPOCH, run = execFileSync) {
  // Source archives can pass git show -s --format=%ct HEAD as a build argument.
  if (!epoch) {
    try {
      epoch = run('git', ['show','-s','--format=%ct','HEAD'], {
        cwd: __dirname, encoding:'utf8', stdio:['ignore','pipe','ignore'], timeout:5000
      }).trim();
    } catch { return ''; }
  }
  if (!/^[1-9]\d{8,9}$/.test(epoch)) return '';
  // Modern Beijing time is UTC+08:00 regardless of the builder's local zone.
  return new Date((Number(epoch)+8*3600)*1000).toISOString().slice(0,19)
    .replace('T',' ').replaceAll(':','-');
}

module.exports = {readCommitTime};
