// Where "support my work" payments go. Payment Link URLs are public, not secrets.
const supportLinks = {
  // Optional, one-off Stripe Payment Links on the Hong Kong account (HKD).
  // Each link redirects to https://hillmanchan.com/handbook/ai-engineer?thanks=1 after payment.
  currencySymbol: 'HK$',
  handbookTiers: [
    { amount: 10, url: 'https://buy.stripe.com/9B6bIVenu6LY0sXgyF3Nm0a' },
    { amount: 20, url: 'https://buy.stripe.com/7sY8wJfryb2e8Zt0zH3Nm0b' },
  ],
  // "Customise": the reader types a whole amount in the pop-up, and the handbook Worker
  // (infrastructure/cloudflare/handbook-downloads) opens a Stripe Checkout for exactly that amount.
  // A Payment Link cannot do it: its address cannot carry an amount, and Hong Kong accounts cannot
  // let customers choose a price. The Worker accepts the same range, so keep the two in step.
  handbookCustom: { checkout: '/api/handbook/checkout', minimum: 5, maximum: 5000 },
  // Shown instead when there is no way to pay.
  buyMeACoffee: 'https://buymeacoffee.com/hillmanchan709',
};

// Payments may only ever be sent to Stripe's hosted checkout over HTTPS: a Payment Link
// (buy.stripe.com) or a Checkout Session (checkout.stripe.com).
export function isStripeCheckoutUrl(url) {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'https:' && (hostname === 'buy.stripe.com' || hostname === 'checkout.stripe.com');
  } catch {
    return false;
  }
}

// The site's own endpoint that opens a "Customise" checkout. Anything else is never offered.
export function isHandbookCheckout(path) {
  return typeof path === 'string' && /^\/api\/handbook\/[a-z-]+$/.test(path);
}

export default supportLinks;
