import supportLinks, { isHandbookCheckout, isStripeCheckoutUrl } from './supportLinks';

// Moved as-is from HandbookPage.test.js when the handbook home stopped offering downloads.
const configuredTiers = supportLinks.handbookTiers;
const configuredCustom = supportLinks.handbookCustom;

test('every fixed amount is a distinct Stripe checkout link, and Customise uses the site’s own checkout', () => {
  const urls = configuredTiers.map((tier) => tier.url);

  expect(configuredTiers.map((tier) => tier.amount)).toEqual([10, 20]);
  expect(new Set(urls).size).toBe(urls.length);
  urls.forEach((url) => expect(isStripeCheckoutUrl(url)).toBe(true));
  expect(configuredCustom).toEqual({ checkout: '/api/handbook/checkout', minimum: 5, maximum: 5000 });
  expect(isHandbookCheckout(configuredCustom.checkout)).toBe(true);
});

test('only Stripe’s hosted checkout counts as a place to pay', () => {
  expect(isStripeCheckoutUrl('https://buy.stripe.com/abc')).toBe(true);
  expect(isStripeCheckoutUrl('https://checkout.stripe.com/c/pay/cs_live_abc')).toBe(true);
  ['http://checkout.stripe.com/c/pay/x', 'https://checkout.stripe.com.example.net/x', 'https://evil.example/checkout.stripe.com',
    'javascript:alert(1)', '/api/handbook/checkout', undefined].forEach((url) => expect(isStripeCheckoutUrl(url)).toBe(false));
});
