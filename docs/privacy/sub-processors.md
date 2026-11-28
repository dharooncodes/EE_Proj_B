# Sub-processors

> **NEEDS LEGAL REVIEW.** Transfer mechanisms and locations must be
> confirmed against each provider's current terms before launch.

Third parties that process personal data for Diagnosis Unknown. This
list is published to university tenants (DPA, Article 28(2)) and
linked from the privacy notice. Tell tenants before adding or changing
a sub-processor.

Last updated: 2026-11-28.

## Hosting region

All tenants, public and university, are hosted in **London (UK)**
(decision 8 in `COMPLIANCE.md`). The UK has an EU adequacy decision.

## List

| Sub-processor | Purpose | Data | Location | Status |
|---|---|---|---|---|
| Supabase (on AWS) | Postgres database and authentication | Everything in `data-inventory.md` | London, eu-west-2 | Chosen, not yet deployed |
| Fly.io | Hosting the API and web app | Requests in transit, logs (no IPs or bodies) | London, lhr (US company) | Chosen, not yet deployed |
| Cloudflare (Turnstile) | CAPTCHA at sign-up and sign-in | IP, browser signals | Global edge (US company) | In use |
| Brevo or Resend | Sending sign-in and retention emails | Email address, message | Brevo: EU (France) | Not decided |
| GitHub (Actions) | Running the daily retention job | Email addresses in transit while the job runs | US | Planned |
| Error tracker (for example Sentry) | Crash reports, scrubbed (S20) | Pseudonymous ids, stack frames | Prefer an EU region | Not decided |

## Transfers

US-based providers need a transfer mechanism: the UK IDTA or UK
Addendum, EU SCCs, or Data Privacy Framework certification.

## Not used

- **No AI or LLM provider.** ARIA is rules-based (decision 7). Adding
  one would mean a new sub-processor, an AI disclosure and scrubbing
  free text before it is sent.
- No analytics or advertising providers.
- No payment provider.
