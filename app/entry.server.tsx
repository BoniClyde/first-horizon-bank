import type { RouterContextProvider, EntryContext } from "react-router";
import { ServerRouter } from "react-router";
import { renderToString } from "react-dom/server";
import { pages } from "./pages.server";

export default async function handleRequest(
  request: Request,
  responseStatusCode: number,
  responseHeaders: Headers,
  routerContext: EntryContext,
  _loadContext: RouterContextProvider
) {
  const url = new URL(request.url);
  let pathname = url.pathname.replace(/\/$/, "") || "/";

  // Redirect .html → clean path
  if (pathname.endsWith(".html")) {
    const clean = pathname.replace(/\.html$/, "").replace(/\/index$/, "") || "/";
    return new Response(null, {
      status: 301,
      headers: { Location: clean },
    });
  }

  // Serve bank HTML directly — bypass React root layout entirely
  const html = pages[pathname];
  if (html) {
    return new Response(html, {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }

  // Fallback: React Router renders error/404 pages
  const body = renderToString(
    <ServerRouter context={routerContext} url={request.url} />
  );

  responseHeaders.set("Content-Type", "text/html");
  return new Response("<!DOCTYPE html>" + body, {
    status: responseStatusCode,
    headers: responseHeaders,
  });
}
