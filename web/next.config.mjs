/** @type {import('next').NextConfig} */
const nextConfig = {
  // Prototypes opened in the viewer decide their own trailing slashes.
  skipTrailingSlashRedirect: true,
  async rewrites() {
    if (!process.env.VIEW_ORIGIN) return [];
    const host = new URL(process.env.VIEW_ORIGIN).hostname.replace(/\./g, '\\.');
    // Before files, so a prototype's own /_next and /cc.js paths reach the prototype, not this app.
    return { beforeFiles: [{ source: '/:path*', has: [{ type: 'host', value: host }], destination: '/viewer/:path*' }] };
  },
  async headers() {
    // Both scripts are loaded from other people's sites.
    const fonts = { source: '/fonts/:path*', headers: [{ key: 'Access-Control-Allow-Origin', value: '*' }, { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] };
    return [fonts, ...['/cc.js', '/embed.js'].map(source => ({ source, headers: [{ key: 'Access-Control-Allow-Origin', value: '*' }, { key: 'Cache-Control', value: 'no-cache' }] }))];
  },
};
export default nextConfig;
