import type { NextConfig } from "next";
import { fileURLToPath } from "node:url";
import { enabledNetworks } from "./src/lib/networks";

// Browser-side reads (allowance, receipts, balances) go straight to each network's public RPC.
const rpcOrigins = [...new Set(enabledNetworks().map((n) => new URL(n.chain.rpcUrls.default.http[0]).origin))];

// WalletConnect relay (websocket), Reown APIs for the QR modal.
const walletConnect = [
  "wss://relay.walletconnect.org",
  "wss://relay.walletconnect.com",
  "https://*.walletconnect.org",
  "https://*.walletconnect.com",
  "https://*.reown.com",
  "https://api.web3modal.org",
].join(" ");

// Email and social sign-in (Privy), only when its app id is set: its auth iframe and API, its RPC for the
// embedded wallet, and the Cloudflare check it shows on sign-in (Privy's documented CSP).
const privy = process.env.NEXT_PUBLIC_PRIVY_APP_ID
  ? {
      script: "https://challenges.cloudflare.com",
      connect: "https://auth.privy.io https://*.rpc.privy.systems https://explorer-api.walletconnect.com",
      frame: "https://auth.privy.io https://challenges.cloudflare.com",
    }
  : { script: "", connect: "", frame: "" };

// Permissive enough not to break Next/RSC, strict enough to add real defense.
// img-src allows https: so externally-hosted impact evidence images render.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' 'unsafe-eval' ${privy.script}`.trim(),
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data: https://fonts.reown.com",
  // tiles.openfreemap.org: map style, tiles, fonts and icons of the place map (no key, no account).
  `connect-src 'self' ${rpcOrigins.join(" ")} ${walletConnect} https://tiles.openfreemap.org ${privy.connect}`.trim(),
  // The map draws in a worker served by this site (public/vendor).
  "worker-src 'self'",
  // WalletConnect domain verification runs in an iframe
  `frame-src https://verify.walletconnect.org https://verify.walletconnect.com ${privy.frame}`.trim(),
  `child-src https://verify.walletconnect.org https://verify.walletconnect.com ${privy.frame}`.trim(),
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-DNS-Prefetch-Control", value: "on" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  // Self-contained server bundle for the Docker image (apps/web/.next/standalone/…/server.js).
  output: "standalone",
  // Monorepo root, so file tracing pulls in the workspace packages' files for the standalone output.
  outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)),
  // Workspace packages are shipped as TypeScript source; let Next compile them.
  transpilePackages: ["@rb/db", "@rb/impact-engine", "@rb/pipeline"],
  // Native/WASM DB drivers and the photo libraries load at runtime (Node), not bundled.
  serverExternalPackages: ["@electric-sql/pglite", "postgres", "sharp", "heic-decode", "libheif-js", "exifr"],
  // ESLint not configured for the new app yet; lint is run separately.
  eslint: { ignoreDuringBuilds: true },
  // wagmi/walletconnect connectors reference optional React-Native / pretty-logging deps we don't use
  // in the browser — externalize them so the build doesn't warn about unresolved optional modules.
  webpack: (config) => {
    config.externals = [...(config.externals ?? []), "pino-pretty", "lokijs", "encoding"];
    config.resolve = config.resolve ?? {};
    config.resolve.fallback = {
      ...(config.resolve.fallback ?? {}),
      "@react-native-async-storage/async-storage": false,
    };
    return config;
  },
};

export default nextConfig;
