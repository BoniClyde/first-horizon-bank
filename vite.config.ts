import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { join } from "path";
import { readFileSync, existsSync } from "fs";

const root = import.meta.dirname;
const appDir = join(root, "app");
const pagesDir = join(appDir, "pages");

// Map of URL path -> file path (resolved at config time, not request time)
const pageFiles: Record<string, string> = {
  "/": join(appDir, "index-static.html"),
  "/admin": join(pagesDir, "admin.html"),
  "/login": join(pagesDir, "login.html"),
  "/register": join(pagesDir, "register.html"),
  "/dashboard": join(pagesDir, "dashboard/index.html"),
  "/dashboard/transfer": join(pagesDir, "dashboard/transfer.html"),
  "/dashboard/transactions": join(pagesDir, "dashboard/transactions.html"),
  "/dashboard/notifications": join(pagesDir, "dashboard/notifications.html"),
  "/dashboard/analytics": join(pagesDir, "dashboard/analytics.html"),
  "/dashboard/cards": join(pagesDir, "dashboard/cards.html"),
  "/dashboard/profile": join(pagesDir, "dashboard/profile.html"),
  "/dashboard/support": join(pagesDir, "dashboard/support.html"),
  "/dashboard/stocks": join(pagesDir, "dashboard/stocks.html"),
  "/dashboard/beneficiaries": join(pagesDir, "dashboard/beneficiaries.html"),
  "/dashboard/scheduled": join(pagesDir, "dashboard/scheduled.html"),
  "/dashboard/fx": join(pagesDir, "dashboard/fx.html"),
  "/dashboard/emails": join(pagesDir, "dashboard/emails.html"),
  "/dashboard/statement": join(pagesDir, "dashboard/statement.html"),
  "/personal/checking": join(pagesDir, "personal/checking.html"),
  "/personal/savings": join(pagesDir, "personal/savings.html"),
  "/personal/debit-cards": join(pagesDir, "personal/debit-cards.html"),
  "/personal/credit-cards": join(pagesDir, "personal/credit-cards.html"),
  "/personal/deposit-rates": join(pagesDir, "personal/deposit-rates.html"),
  "/personal/lending-team": join(pagesDir, "personal/lending-team.html"),
  "/personal/home-loans": join(pagesDir, "personal/home-loans.html"),
  "/personal/vehicle-and-personal-loans": join(pagesDir, "personal/vehicle-and-personal-loans.html"),
  "/personal/additional-services": join(pagesDir, "personal/additional-services.html"),
  "/personal/contact-a-personal-banking-expert": join(pagesDir, "personal/contact-a-personal-banking-expert.html"),
  "/business/checking": join(pagesDir, "business/checking.html"),
  "/business/savings": join(pagesDir, "business/savings.html"),
  "/business/debit-cards": join(pagesDir, "business/debit-cards.html"),
  "/business/credit-cards": join(pagesDir, "business/credit-cards.html"),
  "/business/lending-team": join(pagesDir, "business/lending-team.html"),
  "/business/loans-and-lines-of-credit": join(pagesDir, "business/loans-and-lines-of-credit.html"),
  "/business/sba-lending": join(pagesDir, "business/sba-lending.html"),
  "/business/treasury-and-merchant-solutions": join(pagesDir, "business/treasury-and-merchant-solutions.html"),
  "/business/additional-services": join(pagesDir, "business/additional-services.html"),
  "/business/contact-a-business-expert": join(pagesDir, "business/contact-a-business-expert.html"),
  "/digital/online-banking": join(pagesDir, "digital/online-banking.html"),
  "/digital/mobile-banking": join(pagesDir, "digital/mobile-banking.html"),
  "/digital/mobile-wallet": join(pagesDir, "digital/mobile-wallet.html"),
  "/digital/the-hub": join(pagesDir, "digital/the-hub.html"),
  "/digital/online-banking-customer-awareness": join(pagesDir, "digital/online-banking-customer-awareness.html"),
  "/digital/moneytalk": join(pagesDir, "digital/moneytalk.html"),
  "/digital/online-account-opening": join(pagesDir, "digital/online-account-opening.html"),
  "/connect/contact-us": join(pagesDir, "connect/contact-us.html"),
  "/connect/board-of-directors": join(pagesDir, "connect/board-of-directors.html"),
  "/connect/leadership-team": join(pagesDir, "connect/leadership-team.html"),
  "/connect/my-fhb": join(pagesDir, "connect/my-fhb.html"),
  "/connect/our-impact": join(pagesDir, "connect/our-impact.html"),
  "/connect/careers": join(pagesDir, "connect/careers.html"),
  "/connect/investor-relations": join(pagesDir, "connect/investor-relations.html"),
  "/locations": join(pagesDir, "locations.html"),
  "/accessibility-statement": join(pagesDir, "accessibility.html"),
};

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

          // Redirect .html → clean
          if (pathname.endsWith(".html")) {
            const clean = pathname.replace(/\.html$/, "").replace(/\/index$/, "") || "/";
            res.writeHead(301, { Location: clean });
            res.end();
            return;
          }

          const file = pageFiles[pathname];
          if (file && existsSync(file)) {
            res.setHeader("Content-Type", "text/html; charset=utf-8");
            res.end(readFileSync(file, "utf-8"));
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
        changeOrigin: false,  // preserve the browser's Origin header so backend CORS check passes
      },
    },
  },
  resolve: {
    alias: { "~": join(root, "app") },
  },
});
