const {readCommitTime} = require('./scripts/commit-time.cjs');
/** @type {import('next').NextConfig} */
const nextConfig = {
  env: { NEXT_PUBLIC_SLC_COMMIT_TIME: readCommitTime() },
  reactStrictMode: true,
};

module.exports = nextConfig;
