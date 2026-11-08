/** @type {import('next').NextConfig} */
const nextConfig = {
  async headers() {
    // The overlay script is loaded from other sites by the bookmarklet.
    return [{ source: '/tl.js', headers: [{ key: 'Access-Control-Allow-Origin', value: '*' }, { key: 'Cache-Control', value: 'no-cache' }] }];
  },
};
export default nextConfig;
