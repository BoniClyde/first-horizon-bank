/**
 * Site-wide contact & domain configuration.
 * Change values here and every page updates automatically.
 *
 * DOMAIN: swap "demo" for your real domain when ready, e.g. "firsthorizonbank.com"
 */
export const SITE = {
  // ── Domain ──────────────────────────────────────────────────────────────────
  domain: "demo",          // used as: name@demo  /  href="mailto:name@demo"

  // ── Main phone (header button, footer, general contact) ──────────────────
  phone_main_display: "(800) 555-1234",
  phone_main_href:    "tel:8005551234",

  // ── Branch / local ───────────────────────────────────────────────────────
  phone_branch_display: "740-592-4441",
  phone_branch_href:    "tel:7405924441",

  // ── Toll-free lines ──────────────────────────────────────────────────────
  phone_support_display:  "1-888-482-5854",
  phone_support_href:     "tel:18884825854",

  phone_moneytalk_display: "1-888-482-5855",
  phone_moneytalk_href:    "tel:18884825855",

  phone_fraud_display:    "800-237-8990",
  phone_fraud_href:       "tel:8002378990",

  phone_international:    "1-800-558-3424",
  phone_lost_card:        "1-866-552-8855",

  // ── Department emails ────────────────────────────────────────────────────
  email_treasury:         "treasury@demo",
  email_careers:          "careers@demo",
  email_investor:         "investorrelations@demo",

  // ── Staff emails ─────────────────────────────────────────────────────────
  email_anna:             "anna.montle@demo",
  email_brandon:          "brandon.garrett@demo",
  email_cherokee:         "cherokee.stover@demo",
  email_mark:             "mark.hamon@demo",
  email_polly:            "polly.sumney@demo",
  email_sarah:            "sarah.greene@demo",
  email_wendy:            "wendy.ohlinger@demo",
};

/**
 * Token map used by pages.server.ts to do placeholder substitution.
 * Keys are the {{TOKEN}} names embedded in HTML files.
 */
export const SITE_TOKENS: Record<string, string> = {
  DOMAIN:                   SITE.domain,
  PHONE_MAIN_DISPLAY:       SITE.phone_main_display,
  PHONE_MAIN_HREF:          SITE.phone_main_href,
  PHONE_BRANCH_DISPLAY:     SITE.phone_branch_display,
  PHONE_BRANCH_HREF:        SITE.phone_branch_href,
  PHONE_SUPPORT_DISPLAY:    SITE.phone_support_display,
  PHONE_SUPPORT_HREF:       SITE.phone_support_href,
  PHONE_MONEYTALK_DISPLAY:  SITE.phone_moneytalk_display,
  PHONE_MONEYTALK_HREF:     SITE.phone_moneytalk_href,
  PHONE_FRAUD_DISPLAY:      SITE.phone_fraud_display,
  PHONE_FRAUD_HREF:         SITE.phone_fraud_href,
  PHONE_INTERNATIONAL:      SITE.phone_international,
  PHONE_LOST_CARD:          SITE.phone_lost_card,
  EMAIL_TREASURY:           SITE.email_treasury,
  EMAIL_CAREERS:            SITE.email_careers,
  EMAIL_INVESTOR:           SITE.email_investor,
  EMAIL_ANNA:               SITE.email_anna,
  EMAIL_BRANDON:            SITE.email_brandon,
  EMAIL_CHEROKEE:           SITE.email_cherokee,
  EMAIL_MARK:               SITE.email_mark,
  EMAIL_POLLY:              SITE.email_polly,
  EMAIL_SARAH:              SITE.email_sarah,
  EMAIL_WENDY:              SITE.email_wendy,
};
