import { pages } from "../pages.server";

export async function loader() {
  throw new Response(pages["/"], {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

export default function Home() {
  return null;
}
