import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { join } from "path";

// Import the assembled pages map — this is the single source of truth for all pages.
// Marketing pages are assembled from template-header.html + unique content + template-footer.html.
// Dashboard/login/admin pages are served as-is.
import { pages } from "./app/pages.server";

const root = import.meta.dirname;

export default defineConfig({
  plugins: [
    tailwindcss(),
    reactRouter(),
    {
      name: "serve-bank-pages",
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          let pathname = (req.url || "/").split("?")[0];
          if (pathname !== "/" && pathname.endsWith("/")) pathname = pathname.slice(0, -1);

          // Redirect .html → clean URL
          if (pathname.endsWith(".html")) {
            const clean = pathname.replace(/\.html$/, "").replace(/\/index$/, "") || "/";
            res.writeHead(301, { Location: clean });
            res.end();
            return;
          }

          const html = pages[pathname];
          if (html) {
            res.setHeader("Content-Type", "text/html; charset=utf-8");
            res.end(html);
            return;
          }
          next();
        });
      },
    },
  ],
  server: {
    proxy: {
      "/api": {
        target: "http://localhost:8788",
        changeOrigin: false,
      },
    },
  },
  resolve: {
    alias: { "~": join(root, "app") },
  },
});
