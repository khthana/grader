import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: 'standalone',
  allowedDevOrigins: ['192.168.240.1'],
  async redirects() {
    return [
      { source: '/', destination: '/login', permanent: false },
      // The Pre/Post-test pages moved from …/quizzes (#189); old links land on the
      // same page. Temporary, so no browser caches it. The API keeps /quizzes.
      {
        source: '/courses/:code/:year/:semester/quizzes/:path*',
        destination: '/courses/:code/:year/:semester/pre-post-tests/:path*',
        permanent: false,
      },
    ]
  },
};

export default nextConfig;
