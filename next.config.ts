import type { NextConfig } from "next";
import path from "path";
import { execFileSync } from "node:child_process";
import withPWAInit from "@ducanh2912/next-pwa";

const withPWA = withPWAInit({
  dest: "public",
  // Only enable PWA in production to avoid issues during development
  disable: process.env.NODE_ENV === "development",
});

let releaseSha = process.env.RELEASE_SHA || process.env.VERCEL_GIT_COMMIT_SHA || '';
if (!releaseSha) {
  try { releaseSha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* Source archives may have no Git metadata. */ }
}
const nextConfig: NextConfig = {
  env: { RELEASE_SHA: /^[a-f0-9]{40}$/.test(releaseSha) ? releaseSha : 'unknown' },
  turbopack: {
    root: path.resolve(__dirname),
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '**',
      },
      {
        protocol: 'http',
        hostname: '**',
      },
    ],
  },
};

export default withPWA(nextConfig);
