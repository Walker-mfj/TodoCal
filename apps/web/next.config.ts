import type { NextConfig } from "next";
const staticExport = process.env["STATIC_EXPORT"] === "true";
const config: NextConfig = {
  ...(staticExport
    ? { output: "export" as const, images: { unoptimized: true } }
    : {}),
  devIndicators: false,
  productionBrowserSourceMaps: process.env["MONITORING_SOURCE_MAPS"] === "true",
  ...(!staticExport
    ? {
        async rewrites() {
          const expense =
            process.env["EXPENSE_PORT"] === "3004" ? "3004" : "3001";
          return [
            ...(process.env["NEXT_PUBLIC_EXPENSE_ENABLED"] === "true"
              ? [
                  {
                    source: "/expense/:path*",
                    destination:
                      "http://127.0.0.1:" + expense + "/expense/:path*",
                  },
                ]
              : []),
            {
              source: "/api/:path*",
              destination: `${process.env["API_URL"] || "http://127.0.0.1:8080"}/api/:path*`,
            },
          ];
        },
      }
    : {}),
};
export default config;
