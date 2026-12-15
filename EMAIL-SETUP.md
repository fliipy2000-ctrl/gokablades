# Automatic invoice emails

When a customer submits the Book Pickup form, `functions/api/book.js` (a Cloudflare Pages Function)
emails the invoice to the customer and a copy to the business, using Resend (resend.com).
If the function is not configured or fails, the form falls back to opening the customer's email app.

## One-time setup

1. Create a free account at resend.com and **add and verify your domain** (gokablades.com) by adding the DNS records it shows you.
2. Create an **API key** in Resend (Sending access is enough).
3. In Cloudflare: your Pages project > **Settings > Variables and secrets**, add for Production:
   - `RESEND_API_KEY` (type: Secret) = the key from step 2
   - `FROM_EMAIL` = `Goka Blades <invoices@gokablades.com>` (must be on the verified domain)
   - `OWNER_EMAIL` = `info@gokablades.com`
   - `SITE_URL` = `https://gokablades.com` (used for the logo in the email)
4. **Redeploy** the project (Deployments > Retry deployment) so the variables take effect.
5. Submit a test booking with your own email address.

Never put the API key in the repository.
