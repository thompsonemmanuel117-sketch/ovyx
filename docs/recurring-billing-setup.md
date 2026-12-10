# OVYX recurring billing setup

> **Status: draft implementation. Do not enable live subscriptions yet.** The provider handlers are being completed and must pass the full test-mode lifecycle suite and required repository checks before this is production-ready.

## Provider model

- **Paystack:** Nigerian naira (NGN) monthly plans. Paystack's subscription API supports card and Nigerian direct-debit authorizations.
- **Stripe:** international USD monthly subscriptions using Stripe Checkout subscription mode.
- OVYX grants or renews paid access only after a verified provider event is matched to the original OVYX account, plan, subscription and amount snapshot.
- Browser callbacks are not payment authority. Firebase email verification and server-side account binding remain required.

## Cloudflare environment

Configure secrets and variables in the OVYX Cloudflare Pages/Workers environment. Keep Preview/Test and Production values separate. Never commit provider credentials or paste them into chat.

| Variable | Purpose |
| --- | --- |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Existing Firebase Admin service-account JSON used by server-side Firestore operations. |
| `FIREBASE_PROJECT_ID` | Firebase project ID fallback where required by the existing Firebase runtime. |
| `STRIPE_SECRET_KEY` | Stripe API secret for creating Checkout sessions and retrieving subscriptions. |
| `STRIPE_WEBHOOK_SECRET` | Signing secret for the Stripe webhook endpoint. |
| `PAYSTACK_SECRET_KEY` | Paystack API secret used to verify transactions and retrieve subscriptions. |
| `PAYSTACK_WEBHOOK_SECRET` | Paystack timestamped webhook signing secret (`whsec_...`) when the endpoint sends `Paystack-Signature`. The legacy `x-paystack-signature` path remains supported during migration. |
| `PAYSTACK_PRO_MONTHLY_PLAN_CODE` | Paystack plan code for the OVYX PRO monthly NGN plan. |
| `PAYSTACK_MAX_MONTHLY_PLAN_CODE` | Paystack plan code for the OVYX MAX monthly NGN plan. |

Do not use placeholder plan codes. Each Paystack plan must be configured in the same Paystack environment as its API key, use the `monthly` interval and `NGN` currency, and have an amount matching the authoritative OVYX server-side price. The handler rejects a subscription whose provider plan does not match the configured OVYX tier.

## Webhook endpoints

Register these HTTPS endpoints with the providers:

- Stripe: `https://YOUR_OVYX_HOST/api/payments/stripe-webhook`
- Paystack: `https://YOUR_OVYX_HOST/api/payments/paystack-webhook`

Replace `YOUR_OVYX_HOST` with the actual OVYX production host. Do not register a preview URL as the live webhook destination.

### Stripe events

Subscribe the Stripe endpoint to:

- `checkout.session.completed`
- `checkout.session.async_payment_succeeded`
- `invoice.paid`
- `invoice.payment_failed`
- `customer.subscription.updated`
- `customer.subscription.deleted`

The endpoint verifies the raw-body Stripe signature. Recurring invoice and subscription events are also checked against the original OVYX payment order, authenticated account UID, subscription ID, plan tier, currency and expected minor-unit amount.

### Paystack events

Subscribe the Paystack endpoint to:

- `charge.success`
- `subscription.create`
- `invoice.payment_failed`
- `subscription.not_renew`
- `subscription.disable`

The endpoint verifies the raw-body signature. For the timestamped `Paystack-Signature` header, configure `PAYSTACK_WEBHOOK_SECRET`; for the legacy `x-paystack-signature` header, the existing `PAYSTACK_SECRET_KEY` verification remains available while migrating. Paystack retries failed webhook deliveries, so handlers must be idempotent.

## Lifecycle behavior

- Successful initial checkout activates the selected paid tier after server verification.
- A verified recurring invoice/charge renews the current tier and updates the provider billing period.
- Failed recurring payments move the subscription to `past_due`; they do not silently grant a new billing period.
- A Paystack `subscription.not_renew` or Stripe cancel-at-period-end update records non-renewal while retaining access through the paid period.
- Confirmed provider disablement/deletion expires the subscription and downgrades paid capabilities.
- Duplicate provider events are protected by Firestore idempotency records. Failed or abandoned claims can be retried after a bounded five-minute lease using Firestore update-time preconditions.

## Before enabling live billing

1. Create the two monthly Paystack plans in the correct environment and add their exact plan codes to Cloudflare.
2. Configure Stripe and Paystack test-mode keys and webhook signing secrets in Preview.
3. Deliver real test-mode initial checkout, first subscription creation, at least one renewal, a failed payment, a recovery, non-renewal, and final cancellation/expiry for both providers.
4. Confirm that duplicate and resent webhook events do not double-extend access or double-credit anything.
5. Confirm that a different customer's email, UID, subscription ID, plan code, amount or currency is rejected.
6. Run the full repository CI suite on the latest PR commit and verify all required browser/backend checks are green.
7. Only after those checks and a manual review should the PR be marked ready and live provider credentials/webhook endpoints be configured.

The current PR remains a draft until this checklist is completed. No live provider configuration is changed by this document.
