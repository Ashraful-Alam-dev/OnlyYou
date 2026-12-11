import type { NextConfig } from "next";

// Server-only: the browser never calls the API directly (except the WebSocket, D-011).
const API_URL = process.env.API_URL ?? "http://localhost:4100";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  images: {
    // Photos are private Cloudinary assets delivered through signed URLs (D-004).
    remotePatterns: [{ protocol: "https", hostname: "res.cloudinary.com" }],
  },
  // /api/* is proxied to the NestJS API, so the auth cookies are first-party (same origin).
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_URL}/api/:path*` }];
  },
};

export default nextConfig;
