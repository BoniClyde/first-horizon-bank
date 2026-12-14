import type { LoaderFunctionArgs } from "react-router";

// Catch-all route — returns a clean 404 instead of crashing.
// Static assets (served from public/) never reach here in production
// because Cloudflare / Vite serves them before React Router sees them.
export async function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);

  // Let actual asset requests pass through silently with a 404
  // rather than throwing an error that fills the console.
  return new Response(`Not found: ${url.pathname}`, {
    status: 404,
    headers: { "Content-Type": "text/plain" },
  });
}

export default function NotFound() {
  return null;
}
