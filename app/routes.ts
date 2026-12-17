import { type RouteConfig, index, route, prefix } from "@react-router/dev/routes";

export default [
    route("admin", "routes/page.tsx", { id: "admin" }),
    index("routes/home.tsx"),

    // ── Auth & Dashboard ────────────────────────────────────────────
    route("login", "routes/page.tsx", { id: "login" }),
    route("register", "routes/page.tsx", { id: "register" }),
    route("dashboard", "routes/page.tsx", { id: "dashboard" }),
    route("dashboard/transfer", "routes/page.tsx", { id: "dashboard-transfer" }),
    route("dashboard/transactions", "routes/page.tsx", { id: "dashboard-transactions" }),
    route("dashboard/notifications", "routes/page.tsx", { id: "dashboard-notifications" }),

    // ── Personal ──────────────────────────────────────────────────────
    route("personal/checking", "routes/page.tsx", { id: "personal-checking" }),
    route("personal/savings", "routes/page.tsx", { id: "personal-savings" }),
    route("personal/debit-cards", "routes/page.tsx", { id: "personal-debit-cards" }),
    route("personal/credit-cards", "routes/page.tsx", { id: "personal-credit-cards" }),
    route("personal/deposit-rates", "routes/page.tsx", { id: "personal-deposit-rates" }),
    route("personal/lending-team", "routes/page.tsx", { id: "personal-lending-team" }),
    route("personal/home-loans", "routes/page.tsx", { id: "personal-home-loans" }),
    route("personal/vehicle-and-personal-loans", "routes/page.tsx", { id: "personal-vehicle-loans" }),
    route("personal/additional-services", "routes/page.tsx", { id: "personal-additional" }),
    route("personal/contact-a-personal-banking-expert", "routes/page.tsx", { id: "personal-contact" }),

    // .html redirects for personal
    route("personal/checking.html", "routes/page.tsx", { id: "personal-checking-html" }),
    route("personal/savings.html", "routes/page.tsx", { id: "personal-savings-html" }),
    route("personal/debit-cards.html", "routes/page.tsx", { id: "personal-debit-html" }),
    route("personal/credit-cards.html", "routes/page.tsx", { id: "personal-credit-html" }),
    route("personal/deposit-rates.html", "routes/page.tsx", { id: "personal-rates-html" }),
    route("personal/lending-team.html", "routes/page.tsx", { id: "personal-lending-html" }),
    route("personal/home-loans.html", "routes/page.tsx", { id: "personal-loans-html" }),
    route("personal/vehicle-and-personal-loans.html", "routes/page.tsx", { id: "personal-vehicle-html" }),
    route("personal/additional-services.html", "routes/page.tsx", { id: "personal-additional-html" }),
    route("personal/contact-a-personal-banking-expert.html", "routes/page.tsx", { id: "personal-contact-html" }),

    // ── Business ──────────────────────────────────────────────────────
    route("business/checking", "routes/page.tsx", { id: "business-checking" }),
    route("business/savings", "routes/page.tsx", { id: "business-savings" }),
    route("business/debit-cards", "routes/page.tsx", { id: "business-debit-cards" }),
    route("business/credit-cards", "routes/page.tsx", { id: "business-credit-cards" }),
    route("business/lending-team", "routes/page.tsx", { id: "business-lending-team" }),
    route("business/loans-and-lines-of-credit", "routes/page.tsx", { id: "business-loans" }),
    route("business/sba-lending", "routes/page.tsx", { id: "business-sba" }),
    route("business/treasury-and-merchant-solutions", "routes/page.tsx", { id: "business-treasury" }),
    route("business/additional-services", "routes/page.tsx", { id: "business-additional" }),
    route("business/contact-a-business-expert", "routes/page.tsx", { id: "business-contact" }),

    route("business/checking.html", "routes/page.tsx", { id: "business-checking-html" }),
    route("business/savings.html", "routes/page.tsx", { id: "business-savings-html" }),
    route("business/debit-cards.html", "routes/page.tsx", { id: "business-debit-html" }),
    route("business/credit-cards.html", "routes/page.tsx", { id: "business-credit-html" }),
    route("business/lending-team.html", "routes/page.tsx", { id: "business-lending-html" }),
    route("business/loans-and-lines-of-credit.html", "routes/page.tsx", { id: "business-loans-html" }),
    route("business/sba-lending.html", "routes/page.tsx", { id: "business-sba-html" }),
    route("business/treasury-and-merchant-solutions.html", "routes/page.tsx", { id: "business-treasury-html" }),
    route("business/additional-services.html", "routes/page.tsx", { id: "business-additional-html" }),
    route("business/contact-a-business-expert.html", "routes/page.tsx", { id: "business-contact-html" }),

    // ── Digital ───────────────────────────────────────────────────────
    route("digital/online-banking", "routes/page.tsx", { id: "digital-online-banking" }),
    route("digital/mobile-banking", "routes/page.tsx", { id: "digital-mobile-banking" }),
    route("digital/mobile-wallet", "routes/page.tsx", { id: "digital-mobile-wallet" }),
    route("digital/the-hub", "routes/page.tsx", { id: "digital-the-hub" }),
    route("digital/online-banking-customer-awareness", "routes/page.tsx", { id: "digital-awareness" }),
    route("digital/moneytalk", "routes/page.tsx", { id: "digital-moneytalk" }),
    route("digital/online-account-opening", "routes/page.tsx", { id: "digital-account-opening" }),

    route("digital/online-banking.html", "routes/page.tsx", { id: "digital-online-html" }),
    route("digital/mobile-banking.html", "routes/page.tsx", { id: "digital-mobile-html" }),
    route("digital/mobile-wallet.html", "routes/page.tsx", { id: "digital-wallet-html" }),
    route("digital/the-hub.html", "routes/page.tsx", { id: "digital-hub-html" }),
    route("digital/online-banking-customer-awareness.html", "routes/page.tsx", { id: "digital-awareness-html" }),
    route("digital/moneytalk.html", "routes/page.tsx", { id: "digital-moneytalk-html" }),
    route("digital/online-account-opening.html", "routes/page.tsx", { id: "digital-opening-html" }),

    // ── Connect ───────────────────────────────────────────────────────
    route("connect/contact-us", "routes/page.tsx", { id: "connect-contact" }),
    route("connect/board-of-directors", "routes/page.tsx", { id: "connect-board" }),
    route("connect/leadership-team", "routes/page.tsx", { id: "connect-leadership" }),
    route("connect/my-fhb", "routes/page.tsx", { id: "connect-my-fhb" }),
    route("connect/our-impact", "routes/page.tsx", { id: "connect-impact" }),
    route("connect/careers", "routes/page.tsx", { id: "connect-careers" }),
    route("connect/investor-relations", "routes/page.tsx", { id: "connect-investor" }),

    route("connect/contact-us.html", "routes/page.tsx", { id: "connect-contact-html" }),
    route("connect/board-of-directors.html", "routes/page.tsx", { id: "connect-board-html" }),
    route("connect/leadership-team.html", "routes/page.tsx", { id: "connect-leadership-html" }),
    route("connect/my-fhb.html", "routes/page.tsx", { id: "connect-my-fhb-html" }),
    route("connect/our-impact.html", "routes/page.tsx", { id: "connect-impact-html" }),
    route("connect/careers.html", "routes/page.tsx", { id: "connect-careers-html" }),
    route("connect/investor-relations.html", "routes/page.tsx", { id: "connect-investor-html" }),

    // ── Top level ─────────────────────────────────────────────────────
    route("locations", "routes/page.tsx", { id: "locations" }),
    route("locations.html", "routes/page.tsx", { id: "locations-html" }),
    route("accessibility-statement", "routes/page.tsx", { id: "accessibility" }),
    route("accessibility-statement.html", "routes/page.tsx", { id: "accessibility-html" }),

    // ── Catch-all: return 404 for anything unmatched (assets, etc.) ──
    route("*", "routes/not-found.tsx"),

] satisfies RouteConfig;
