/** @type {import('next').NextConfig} */
const nextConfig = { experimental: { serverComponentsExternalPackages: ['pdfkit', 'fontkit'], outputFileTracingIncludes: { '/api/v2/*': ['./assets/fonts/**'] } } }

module.exports = nextConfig
