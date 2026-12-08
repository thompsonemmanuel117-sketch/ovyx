# OVYX payment provider setup

OVYX uses two server-side hosted checkout providers:

- **Paystack — NGN:** Nigerian checkout and the local payment methods enabled on the OVYX Paystack merchant account.
- **Stripe — USD:** International checkout through Stripe-hosted Checkout.

OPay is disabled for new payment orders. The legacy OPay adapter and callback remain in place only to reconcile older OPay orders that may still be pending. Do not configure OPay as a new checkout provider.

## Cloudflare Pages secrets

Configure these as encrypted environment variables in the production Pages project. Add matching test-mode values to the preview environment when testing.

| Secret | Used for |
| --- | --- |
| `PAYSTACK_SECRET_KEY` | Server-side Paystack initialization, verification, refunds and webhook reconciliation |
| `STRIPE_SECRET_KEY` | Server-side Stripe Checkout Session creation, retrieval and refunds |
| `STRIPE_WEBHOOK_SECRET` | Stripe webhook signature verification |

Never add secret values to `index.html`, browser JavaScript, public `vars`, commits, logs or client-side configuration.

## Webhook endpoints

Configure the payment providers to send their signed events to:

- Paystack: `/api/payments/paystack-webhook` — subscribe to successful charge events.
- Stripe: `/api/payments/stripe-webhook` — subscribe to `checkout.session.completed` and `checkout.session.async_payment_succeeded`.

The application verifies provider signatures on the raw request body, checks the stored order reference, account, currency and exact minor-unit amount, and uses idempotent server-side fulfillment. A browser redirect or client-side success message never credits tokens or activates a plan.

## Before enabling live payments

1. Complete merchant onboarding and business verification with each provider.
2. Confirm the Paystack account is approved for NGN and the local methods you intend to offer.
3. Confirm Stripe account eligibility and supported-country onboarding for the legal entity that owns OVYX. Stripe currently lists Nigeria under its Extended network; availability and onboarding requirements must be confirmed with Stripe for the actual account rather than assumed.
4. Configure test-mode keys and webhook signing secrets in Cloudflare Preview.
5. Test successful, canceled, failed, duplicate-webhook and delayed-webhook cases.
6. Only after those tests pass, configure live secrets and live webhook endpoints.

The code deliberately fails closed when a required provider secret is missing or still looks like a placeholder. No live payment is enabled merely by merging this code.
