import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

// Resolve paths relative to this file so it works in both dev and built output
function resolvePage(rel: string): string {
  try {
    const __dir = dirname(fileURLToPath(import.meta.url));
    // Try several candidate roots
    const candidates = [
      join(__dir, rel),                    // co-located (dev SSR)
      join(__dir, "..", rel),              // one level up
      join(__dir, "..", "..", rel),        // two levels up  
      join(process.cwd(), "app", rel),     // cwd/app/
    ];
    for (const c of candidates) {
      try { return readFileSync(c, "utf-8"); } catch { /* try next */ }
    }
  } catch { /* fall through */ }
  return "";
}

export const pages: Record<string, string> = {
  "/": resolvePage("index-static.html"),
  "/admin": resolvePage("pages/admin.html"),
  "/login": resolvePage("pages/login.html"),
  "/register": resolvePage("pages/register.html"),
  "/dashboard": resolvePage("pages/dashboard/index.html"),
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
  "/dashboard/beneficiaries": resolvePage("pages/dashboard/beneficiaries.html"),
  "/dashboard/scheduled": resolvePage("pages/dashboard/scheduled.html"),
  "/dashboard/fx": resolvePage("pages/dashboard/fx.html"),
  "/dashboard/emails": resolvePage("pages/dashboard/emails.html"),
  "/dashboard/statement": resolvePage("pages/dashboard/statement.html"),
  "/personal/checking": resolvePage("pages/personal/checking.html"),
  "/personal/savings": resolvePage("pages/personal/savings.html"),
  "/personal/debit-cards": resolvePage("pages/personal/debit-cards.html"),
  "/personal/credit-cards": resolvePage("pages/personal/credit-cards.html"),
  "/personal/deposit-rates": resolvePage("pages/personal/deposit-rates.html"),
  "/personal/lending-team": resolvePage("pages/personal/lending-team.html"),
  "/personal/home-loans": resolvePage("pages/personal/home-loans.html"),
  "/personal/vehicle-and-personal-loans": resolvePage("pages/personal/vehicle-and-personal-loans.html"),
  "/personal/additional-services": resolvePage("pages/personal/additional-services.html"),
  "/personal/contact-a-personal-banking-expert": resolvePage("pages/personal/contact-a-personal-banking-expert.html"),
  "/business/checking": resolvePage("pages/business/checking.html"),
  "/business/savings": resolvePage("pages/business/savings.html"),
  "/business/debit-cards": resolvePage("pages/business/debit-cards.html"),
  "/business/credit-cards": resolvePage("pages/business/credit-cards.html"),
  "/business/lending-team": resolvePage("pages/business/lending-team.html"),
  "/business/loans-and-lines-of-credit": resolvePage("pages/business/loans-and-lines-of-credit.html"),
  "/business/sba-lending": resolvePage("pages/business/sba-lending.html"),
  "/business/treasury-and-merchant-solutions": resolvePage("pages/business/treasury-and-merchant-solutions.html"),
  "/business/additional-services": resolvePage("pages/business/additional-services.html"),
  "/business/contact-a-business-expert": resolvePage("pages/business/contact-a-business-expert.html"),
  "/digital/online-banking": resolvePage("pages/digital/online-banking.html"),
  "/digital/mobile-banking": resolvePage("pages/digital/mobile-banking.html"),
  "/digital/mobile-wallet": resolvePage("pages/digital/mobile-wallet.html"),
  "/digital/the-hub": resolvePage("pages/digital/the-hub.html"),
  "/digital/online-banking-customer-awareness": resolvePage("pages/digital/online-banking-customer-awareness.html"),
  "/digital/moneytalk": resolvePage("pages/digital/moneytalk.html"),
  "/digital/online-account-opening": resolvePage("pages/digital/online-account-opening.html"),
  "/connect/contact-us": resolvePage("pages/connect/contact-us.html"),
  "/connect/board-of-directors": resolvePage("pages/connect/board-of-directors.html"),
  "/connect/leadership-team": resolvePage("pages/connect/leadership-team.html"),
  "/connect/my-fhb": resolvePage("pages/connect/my-fhb.html"),
  "/connect/our-impact": resolvePage("pages/connect/our-impact.html"),
  "/connect/careers": resolvePage("pages/connect/careers.html"),
  "/connect/investor-relations": resolvePage("pages/connect/investor-relations.html"),
  "/locations": resolvePage("pages/locations.html"),
  "/accessibility-statement": resolvePage("pages/accessibility.html"),
};
