/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
      },
      {
        protocol: 'https',
        hostname: 'plus.unsplash.com',
      },
    ],
  },
  async redirects() {
    return [
      {
        source: '/media-planning',
        destination: '/for-brands',
        permanent: true,
      },
      {
        source: '/media-buying',
        destination: '/for-brands',
        permanent: true,
      },
    ];
  },
};

export default nextConfig;

