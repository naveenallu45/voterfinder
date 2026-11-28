import type { NextConfig } from "next";
import path from "path";

const nextConfig: NextConfig = {
  outputFileTracingRoot: path.join(__dirname),
  experimental: {
    serverActions: {
      bodySizeLimit: "512mb",
    },
    // Large electoral-roll PDFs (middleware still skips /api/import)
    middlewareClientMaxBodySize: "512mb",
  },
  serverExternalPackages: ["@prisma/client", "bcryptjs"],
  images: {
    remotePatterns: [],
    unoptimized: true,
  },
};

export default nextConfig;
