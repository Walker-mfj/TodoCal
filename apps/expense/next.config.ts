import type { NextConfig } from "next";

const config: NextConfig = {
  devIndicators: false,
  ...(process.env["STATIC_EXPORT"] === "true" ? { output: "export" } : {}),
};

export default config;
