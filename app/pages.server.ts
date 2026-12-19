import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { SITE_TOKENS } from "./site.config";

const __dir = dirname(fileURLToPath(import.meta.url));

/** Resolve a file path trying several candidate roots */
function findFile(rel: string): string | null {
  const candidates = [
    join(__dir, rel),
    join(__dir, "..", rel),
    join(__dir, "..", "..", rel),
    join(process.cwd(), "app", rel),
  ];
  for (const c of candidates) {
    try { return readFileSync(c, "utf-8"); } catch { /* next */ }
  }
  return null;
}

/** Replace all {{TOKEN}} placeholders */
function applyTokens(html: string): string {
  return html.replace(/\{\{([A-Z0-9_]+)\}\}/g, (_, key) =>
    Object.prototype.hasOwnProperty.call(SITE_TOKENS, key) ? SITE_TOKENS[key] : `{{${key}}}`
  );
}

// ── Load shared templates once at startup ────────────────────────────────────
const headerTemplate = findFile("template-header.html") ?? "";
const footerTemplate = findFile("template-footer.html") ?? "";

// The header template starts with <!DOCTYPE html> ... <title>PLACEHOLDER</title>
// then the rest of the nav/banner. We split on </title> so we can inject per-page titles.
const TITLE_CLOSE = "</title>";
const headerBeforeTitle = headerTemplate.substring(0, headerTemplate.indexOf(TITLE_CLOSE));
const headerAfterTitle = headerTemplate.substring(headerTemplate.indexOf(TITLE_CLOSE) + TITLE_CLOSE.length);

const dashboardPartials: Record<string, string> = {
  DASHBOARD_SIDEBAR: findFile("partials/dashboard-sidebar.html") ?? "",
  DASHBOARD_MOBILE_HEADER: findFile("partials/dashboard-mobile-header.html") ?? "",
  DASHBOARD_TABS: findFile("partials/dashboard-tabs.html") ?? "",
};

/** Pages with their own full HTML (dashboard, login, admin) — served as-is */
function resolvePage(rel: string): string {
  const html = findFile(rel);
  return html ? applyTokens(html.replace(/<!-- (DASHBOARD_[A-Z_]+) -->/g,
    (marker, key) => dashboardPartials[key] ?? marker)) : "";
}

/**
 * Marketing pages: extract the unique content (between the shared header and
 * the shared footer), then reassemble from the live templates.
 * This means changing template-header.html or template-footer.html updates
 * every marketing page instantly with no per-file edits.
 */
function resolveMarketingPage(rel: string, title: string): string {
  const full = findFile(rel);
  if (!full) return "";

  // Extract the <title> from the page (may differ from our passed title)
  const pageTitle = (() => {
    const start = full.indexOf("<title>");
    const end = full.indexOf("</title>");
    if (start >= 0 && end > start) return full.substring(start + 7, end).trim();
    return title;
  })();

  // Find where the footer begins — that's the end of unique content
  const FOOTER_MARKER = '<footer class="footer';
  const footerIdx = full.indexOf(FOOTER_MARKER);

  // Find where unique content begins — right after the shared header ends.
  // The header ends with the content of headerAfterTitle; find that boundary.
  // We detect it by looking for the first element after the nav (id="main" or first <section> or first <div> after header)
  const CONTENT_MARKERS = ['<div id="main">', '<div id="main"\n', 'id="main"'];
  let contentStart = -1;
  for (const marker of CONTENT_MARKERS) {
    const idx = full.indexOf(marker);
    if (idx >= 0 && (footerIdx < 0 || idx < footerIdx)) {
      contentStart = idx;
      break;
    }
  }

  // Fallback: use the length of the header template as the split point
  if (contentStart < 0) {
    contentStart = headerTemplate.length - 50; // conservative fallback
  }

  const uniqueContent = footerIdx >= 0
    ? full.substring(contentStart, footerIdx)
    : full.substring(contentStart);

  // Assemble: live header template + unique content + live footer template
  const assembled = headerBeforeTitle + pageTitle + TITLE_CLOSE + headerAfterTitle
    + uniqueContent
    + footerTemplate;

  return applyTokens(assembled);
}

// ── Page map ─────────────────────────────────────────────────────────────────
export const pages: Record<string, string> = {
  // ── Static / app shell pages (self-contained, not assembled from templates)
  "/": resolvePage("index-static.html"),
  "/admin": resolvePage("pages/admin.html"),
  "/login": resolvePage("pages/login.html"),
  "/register": resolvePage("pages/register.html"),

  // ── Dashboard pages (self-contained app shell)
  "/dashboard": resolvePage("pages/dashboard/index.html"),
  "/dashboard/kyc": resolvePage("pages/dashboard/kyc.html"),
  "/dashboard/transfer": resolvePage("pages/dashboard/transfer.html"),
  "/dashboard/transactions": resolvePage("pages/dashboard/transactions.html"),
  "/dashboard/notifications": resolvePage("pages/dashboard/notifications.html"),
  "/dashboard/stocks": resolvePage("pages/dashboard/stocks.html"),
  "/dashboard/analytics": resolvePage("pages/dashboard/analytics.html"),
  "/dashboard/cards": resolvePage("pages/dashboard/cards.html"),
  "/dashboard/profile": resolvePage("pages/dashboard/profile.html"),
  "/dashboard/support": resolvePage("pages/dashboard/support.html"),
  "/dashboard/beneficiaries": resolvePage("pages/dashboard/beneficiaries.html"),
  "/dashboard/scheduled": resolvePage("pages/dashboard/scheduled.html"),
  "/dashboard/fx": resolvePage("pages/dashboard/fx.html"),
  "/dashboard/emails": resolvePage("pages/dashboard/emails.html"),
  "/dashboard/statement": resolvePage("pages/dashboard/statement.html"),

  // ── Marketing pages (assembled from shared header + footer templates)
  "/personal/checking": resolveMarketingPage("pages/personal/checking.html", "Checking"),
  "/personal/savings": resolveMarketingPage("pages/personal/savings.html", "Savings"),
  "/personal/debit-cards": resolveMarketingPage("pages/personal/debit-cards.html", "Debit Cards"),
  "/personal/credit-cards": resolveMarketingPage("pages/personal/credit-cards.html", "Credit Cards"),
  "/personal/deposit-rates": resolveMarketingPage("pages/personal/deposit-rates.html", "Deposit Rates"),
  "/personal/lending-team": resolveMarketingPage("pages/personal/lending-team.html", "Lending Team"),
  "/personal/home-loans": resolveMarketingPage("pages/personal/home-loans.html", "Home Loans"),
  "/personal/vehicle-and-personal-loans": resolveMarketingPage("pages/personal/vehicle-and-personal-loans.html", "Vehicle & Personal Loans"),
  "/personal/additional-services": resolveMarketingPage("pages/personal/additional-services.html", "Additional Services"),
  "/personal/contact-a-personal-banking-expert": resolveMarketingPage("pages/personal/contact-a-personal-banking-expert.html", "Contact a Personal Banking Expert"),
  "/business/checking": resolveMarketingPage("pages/business/checking.html", "Business Checking"),
  "/business/savings": resolveMarketingPage("pages/business/savings.html", "Business Savings"),
  "/business/debit-cards": resolveMarketingPage("pages/business/debit-cards.html", "Business Debit Cards"),
  "/business/credit-cards": resolveMarketingPage("pages/business/credit-cards.html", "Business Credit Cards"),
  "/business/lending-team": resolveMarketingPage("pages/business/lending-team.html", "Business Lending Team"),
  "/business/loans-and-lines-of-credit": resolveMarketingPage("pages/business/loans-and-lines-of-credit.html", "Loans & Lines of Credit"),
  "/business/sba-lending": resolveMarketingPage("pages/business/sba-lending.html", "SBA Lending"),
  "/business/treasury-and-merchant-solutions": resolveMarketingPage("pages/business/treasury-and-merchant-solutions.html", "Treasury & Merchant Solutions"),
  "/business/additional-services": resolveMarketingPage("pages/business/additional-services.html", "Business Additional Services"),
  "/business/contact-a-business-expert": resolveMarketingPage("pages/business/contact-a-business-expert.html", "Contact a Business Expert"),
  "/digital/online-banking": resolveMarketingPage("pages/digital/online-banking.html", "Online Banking"),
  "/digital/mobile-banking": resolveMarketingPage("pages/digital/mobile-banking.html", "Mobile Banking"),
  "/digital/mobile-wallet": resolveMarketingPage("pages/digital/mobile-wallet.html", "Mobile Wallet"),
  "/digital/the-hub": resolveMarketingPage("pages/digital/the-hub.html", "The Hub"),
  "/digital/online-banking-customer-awareness": resolveMarketingPage("pages/digital/online-banking-customer-awareness.html", "Online Banking Customer Awareness"),
  "/digital/moneytalk": resolveMarketingPage("pages/digital/moneytalk.html", "MoneyTalk"),
  "/digital/online-account-opening": resolveMarketingPage("pages/digital/online-account-opening.html", "Online Account Opening"),
  "/connect/contact-us": resolveMarketingPage("pages/connect/contact-us.html", "Contact Us"),
  "/connect/board-of-directors": resolveMarketingPage("pages/connect/board-of-directors.html", "Board of Directors"),
  "/connect/leadership-team": resolveMarketingPage("pages/connect/leadership-team.html", "Leadership Team"),
  "/connect/my-fhb": resolveMarketingPage("pages/connect/my-fhb.html", "My FHB"),
  "/connect/our-impact": resolveMarketingPage("pages/connect/our-impact.html", "Our Impact"),
  "/connect/careers": resolveMarketingPage("pages/connect/careers.html", "Careers"),
  "/connect/investor-relations": resolveMarketingPage("pages/connect/investor-relations.html", "Investor Relations"),
  "/locations": resolveMarketingPage("pages/locations.html", "Locations & Hours"),
  "/accessibility-statement": resolveMarketingPage("pages/accessibility.html", "Accessibility Statement"),
};
