import type { NextConfig } from "next";

const config: NextConfig = {
  devIndicators: false,
  ...(process.env["STATIC_EXPORT"] !== "true"
    ? {
        async rewrites() {
          return [
            {
              source: "/api/:path*",
              destination:
                (process.env["API_URL"] || "http://127.0.0.1:8080") +
                "/api/:path*",
            },
          ];
        },
      }
    : {}),
  ...(process.env["STATIC_EXPORT"] === "true" ? { output: "export" } : {}),
};

export default config;
