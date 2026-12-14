import { redirect, type LoaderFunctionArgs } from "react-router";
import { pages } from "../pages.server";

export async function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  let pathname = url.pathname.replace(/\/$/, "") || "/";

  // Redirect .html URLs to clean paths
  if (pathname.endsWith(".html")) {
    const clean = pathname.replace(/\.html$/, "").replace(/\/index$/, "");
    return redirect(clean || "/", 301);
  }

  const html = pages[pathname];
  if (!html) {
    throw new Response("Page not found", { status: 404 });
  }

  // throw the Response so React Router passes it straight to the browser
  // without wrapping it in the root layout
  throw new Response(html, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

export default function Page() {
  return null;
}
