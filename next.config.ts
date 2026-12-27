import type { NextConfig } from "next";

const isDemo = process.env.NEXT_PUBLIC_DEMO === "1";
const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
// Only the demo can live under a path: the app's own API calls start at "/api".
if (basePath && !isDemo) throw new Error("NEXT_PUBLIC_BASE_PATH only works with NEXT_PUBLIC_DEMO=1.");

const nextConfig: NextConfig = {
  ...(basePath && { basePath }),
  poweredByHeader: false,

  async headers() {
    const isProduction = process.env.NODE_ENV === "production";
    const scriptSrc = isProduction
      ? "'self' 'unsafe-inline'"
      : "'self' 'unsafe-inline' 'unsafe-eval'";
    const contentSecurityPolicy = [
      "default-src 'self'",
      `script-src ${scriptSrc}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      // The demo holds nothing worth clickjacking, and its site may show it in a frame.
      `frame-ancestors ${isDemo ? "'self'" : "'none'"}`,
    ].join("; ");

    const securityHeaders = [
      { key: "Content-Security-Policy", value: contentSecurityPolicy },
      { key: "X-Frame-Options", value: isDemo ? "SAMEORIGIN" : "DENY" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      // A demo under another site's path must not set that site's HTTPS policy.
      ...(isProduction && !isDemo
        ? [
            {
              key: "Strict-Transport-Security",
              value: "max-age=31536000; includeSubDomains",
            },
          ]
        : []),
    ];

    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },

  // Next 16.1 defaults this off; CI and Docker preserve .next/cache between builds.
  experimental: {
    turbopackFileSystemCacheForBuild: true,
  },

  // Enable standalone output ONLY for production Docker deployment
  // This creates a minimal server bundle with only necessary dependencies
  // Disabled in development to preserve hot reload functionality
  ...(process.env.NODE_ENV === 'production' && { output: 'standalone' }),

  // Turbopack configuration (Next.js 16 default bundler)
  // File watching/polling is controlled via environment variables:
  // - WATCHPACK_POLLING=true
  // - CHOKIDAR_USEPOLLING=true
  // - TURBOPACK_USE_POLLING=true
  // Set them when running `next dev` inside Docker/WSL2
  turbopack: {
    // Add custom rules here if needed (e.g., webpack loaders)
  },

  // Webpack configuration (fallback for --webpack mode)
  // WSL2 has known issues with filesystem event propagation
  // Polling is required for reliable hot reload in Docker containers
  webpack: (config, { isServer }) => {
    if (!isServer) {
      config.watchOptions = {
        poll: 1000, // Check for changes every second
        aggregateTimeout: 300, // Delay rebuild after the first change
        ignored: ['**/node_modules', '**/.next'], // Don't watch these directories
      };
    }
    return config;
  },
};

export default nextConfig;
