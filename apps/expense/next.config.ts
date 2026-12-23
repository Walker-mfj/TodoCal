import type { NextConfig } from "next";

const config: NextConfig = {
  devIndicators: false,
  env: {
    NEXT_PUBLIC_EXPENSE_INTEGRATED:
      process.env["EXPENSE_INTEGRATED"] === "true" ? "true" : "false",
  },
  ...(process.env["EXPENSE_INTEGRATED"] === "true"
    ? { basePath: "/expense" }
    : {}),
  ...(process.env["STATIC_EXPORT"] !== "true" &&
  process.env["EXPENSE_INTEGRATED"] !== "true"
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
