import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ["invoicefi-off-chain"],
  // invoicefi-off-chain is a symlink to ../off-chain: the bundler root must contain both.
  turbopack: { root: path.join(here, "..") },
};
export default nextConfig;
