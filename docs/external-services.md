# Partner services (BRAC links)

The farmer and buyer dashboards show buttons for partner services that live outside Biponi:

| Dashboard | Button | Provider | Build setting |
|---|---|---|---|
| Farmer | Agricultural Loan | BRAC Microfinance | `VITE_BRAC_MICROFINANCE_URL` |
| Farmer | Savings | BRAC Savings | `VITE_BRAC_SAVINGS_URL` |
| Farmer | Buy Seeds & Fertilizers | BRAC Seeds & Agro | `VITE_BRAC_SEEDS_AGRO_URL` |
| Buyer | Business Insurance | BRAC | `VITE_BRAC_INSURANCE_URL` |

Biponi does not ship any of these addresses. Set each one in the frontend's build environment, for example in the hosting provider's settings or a local `.env.local` that is not committed:

```
VITE_BRAC_MICROFINANCE_URL=https://<the address BRAC gave you>
```

Rules (`frontend/src/lib/external-services.ts`):

- Only absolute `https://` addresses are used. An address with a user name or password, or any other scheme (`http:`, `javascript:`, `data:`, a relative path), is ignored.
- A service with no valid address shows as "Coming soon: this link is not set up yet." It is not a link, so nobody is sent to a broken or invented page.
- Links open in a new tab with `rel="noopener noreferrer"` and no referrer.
- These are public `VITE_` values that are compiled into the browser bundle. Never put a secret in them.
- Rebuild the frontend after changing them. Vite reads them at build time.
