import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  poweredByHeader: false,
  // Docker on Windows and macOS does not pass file-change signals into the
  // container, so the dev server checks for changes instead. compose.yaml sets
  // WATCHPACK_POLLING; it has no effect outside Docker or on production builds.
  ...(process.env.WATCHPACK_POLLING === 'true' ? { watchOptions: { pollIntervalMs: 1000 } } : {}),
};

export default nextConfig;
