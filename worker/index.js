export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === '/api' || path.startsWith('/api/')) {
      return env.BANK_API.fetch(request);
    }
    return env.ASSETS.fetch(request);
  }
};

