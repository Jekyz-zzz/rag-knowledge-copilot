/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    // Load these with Node's own require instead of bundling them with webpack:
    // pdf-parse ships pdfjs-dist (worker files) and a native canvas binary,
    // and cheerio depends on undici, which webpack in Next 14 cannot parse.
    serverComponentsExternalPackages: ["pdf-parse", "cheerio"],
  },
};

module.exports = nextConfig;
