<h1 align="center">বিপণি &nbsp; Biponi</h1>

<p align="center"><strong>A direct agricultural marketplace for Bangladesh</strong><br>
কৃষক ও ক্রেতার সরাসরি দরদাম, যৌথ কেনাবেচা আর পণ্য পৌঁছে দেওয়ার ব্যবস্থা।</p>

<p align="center">
  <a href="https://biponi-phi.vercel.app/"><strong>Open Biponi</strong></a> ·
  <a href="docs/assets/biponi/tour.mp4">Watch the farmer tour</a> ·
  <a href="#inside-the-marketplace">Explore features</a> ·
  <a href="#local-setup">Run locally</a> ·
  <a href="#team">Meet the team</a>
</p>

![Fish, tomatoes, prawns and eggs from the Biponi marketplace](docs/assets/biponi/harvest.webp)

**Team Shohochari · Aethermind 2026 · Agriculture / Agritech · Bangla and English**

A buyer needs 200 kg. Two farmers can supply 100 kg each at an average of ৳53/kg. **What does each kilogram cost once both pickups are included?**

Biponi brings the offers, estimated transport costs and farmer ratings into one comparison. A farmer can also start the trade by posting a harvest, answering a buyer directly or pooling supply with neighbours. Once the two sides agree on an order, they can arrange transport, follow the delivery and verify the handover.

[![Farmer walkthrough in Bangla, from dashboard and product posts to the Bangladesh market map](docs/assets/biponi/tour.gif)](docs/assets/biponi/tour.mp4)

*Farmer view in Bangla. [Open the higher-resolution recording](docs/assets/biponi/tour.mp4) or [explore the public market](https://biponi-phi.vercel.app/) without signing in.*

## A 200 kg purchase, worked through

In this example, the buyer needs both bids to fill the order. Farmer B’s 100 kg costs ৳400 less than Farmer A’s, and the estimated pickup and transport costs are ৳103.31 lower.

![Best-offer results showing a 200 kg request split equally between two farmers, including the estimated delivery cost](docs/assets/biponi/allocation.webp)

| Source | Quantity | Goods | Estimated delivery | Delivered cost |
|---|---:|---:|---:|---:|
| Farmer A | 100 kg | ৳5,500 | ৳609.95 | ৳6,109.95 |
| Farmer B | 100 kg | ৳5,100 | ৳506.64 | ৳5,606.64 |
| **Combined** | **200 kg** | **৳10,600** | **৳1,116.59** | **৳11,716.59** |

The quoted price averages **৳53/kg**. Including collection brings it to **৳58.58/kg**. The coloured bar shows each farmer’s share of cost, even though their shares of the weight are identical. This is a recommendation from the captured example. The buyer still decides which bids to accept, and the final driver fare can differ.

[See the buyer’s controls](docs/assets/biponi/matching.webp) · [Read how the optimizer works](#how-biponi-makes-recommendations)

## Inside the marketplace

| Workspace | What people can do |
|---|---|
| **Visitor** | Browse public products and purchase requests, narrow by area and switch languages before signing in. |
| **Farmer or farm** | Plan a crop, publish stock, respond to demand, negotiate, join a selling group and follow orders and earnings. |
| **Buyer** | Compare sellers, request samples, make offers, pool demand, review bids and confirm receipt. |
| **Driver** | Set vehicle capacity and availability, find jobs, quote a fare, report progress and track earnings. |
| **District agent** | Verify accounts, review listings, reply to local farmers and coordinate sample deliveries. |
| **Administrator** | Manage accounts and agents, review drivers, monitor orders, resolve disputes and reconcile payments. |

### 1. Find supply or publish demand

| Browse what is available | Tell farmers what you need |
|:---:|:---:|
| [![Buyer market with eggs, fish and vegetables](docs/assets/biponi/marketplace.webp)](docs/assets/biponi/marketplace.webp) | [![Buyer requests with deadlines and quantity progress](docs/assets/biponi/demand.webp)](docs/assets/biponi/demand.webp) |

**Farmer-led sale.** A farmer records the product, available quantity, selling unit, quality, asking price, location and pickup window. Photos and videos give buyers a closer look. Buyers can search, filter by location and compare the seller’s reputation before opening a [product page](docs/assets/biponi/product.webp). The catalogue determines which produce, fish, meat and egg varieties appear in a deployment.

**Buyer-led procurement.** A Premium Verified buyer publishes a requirement with a target quantity and bid deadline. Eligible farmers submit offers. The buyer can accept part of a bid and see how much remains to be sourced. A standard buyer can still shop, negotiate and join a group purchase.

**Sample before committing.** A buyer can request a smaller quantity with a note. After farmer approval, the district agent records the buyer company’s driver and updates the sample from assignment through pickup, transit and delivery. Both parties can follow progress. The buyer can leave sample feedback. Company sample drivers stay separate from registered marketplace drivers.

### 2. Negotiate and pool smaller quantities

| Agree on terms | Form a buying group |
|:---:|:---:|
| [![Offer history and photo messages alongside the agreed price](docs/assets/biponi/negotiation.webp)](docs/assets/biponi/negotiation.webp) | [![Group buying progress, member quantity and price limit](docs/assets/biponi/group.webp)](docs/assets/biponi/group.webp) |

- **Offers and chat.** The product, current proposal, earlier offers and messages stay together. Discuss quantity, price and payment terms, share photos, videos or voice notes, and accept or counter an offer. Unread counts and notifications help participants return to the conversation. [View dark mode](docs/assets/biponi/night.webp).
- **Group selling.** A farmer starts a group around their listing and invites others to combine small lots. The listing owner retains control over the price floor.
- **Group buying.** Buyers specify their quantities and maximum prices. The organizer manages membership requests and invitations. Only joined members count toward the total. Capacity and available stock limit new commitments.
- **Price previews.** Participants can check whether a proposed deal meets their limits before agreeing. Groups currently use kilogram-based listings. A preview leaves the seller’s asking price unchanged.

### 3. Read the market by location

| Administrative boundaries | Satellite context |
|:---:|:---:|
| [![Biponi district map with product filters and availability ranking](docs/assets/biponi/availability.webp)](docs/assets/biponi/availability.webp) | [![Satellite imagery with geographic boundaries and district rankings](docs/assets/biponi/satellite.webp)](docs/assets/biponi/satellite.webp) |

Choose a product and move from **district to upazila to union**. The map answers three different questions.

| Question | Evidence |
|---|---|
| What can I buy today? | Active, unexpired listings with stock remaining. Quantities stay separate by selling unit. |
| Where has trade happened? | Confirmed orders in the selected period, attributed to the product’s origin. Samples and cancellations are excluded. |
| What did this area produce historically? | Imported production statistics for the selected crop and period, including 2025 where sourced. Missing data remains distinct from zero production. |

The [Top 5 districts](docs/assets/biponi/districts.webp) control ranks availability, traded quantity, order count or official production. Local posts beneath the map connect the regional picture to individual sellers. A listing without a known union still contributes to national totals.

### 4. Arrange transport and verify delivery

The buyer sets a delivery point. The responsible party requests transport, and drivers can offer a fare. The requester can counter, accept or reject it. Once assigned, the driver reports each milestone.

**Assigned → At pickup → Collected → Heading to buyer → At destination → Delivered**

![Driver view showing delivery milestones, map and completed handover](docs/assets/biponi/delivery.webp)

The progress bar represents reported events. Live position sharing is a separate, consent-based action by the assigned driver. Only the buyer, farmer and assigned driver can read the shared position. Stopping sharing or closing the delivery clears the trail.

For proof of receipt, the buyer can confirm in the app, give the driver a six-digit handover code or complete the applicable cash collection check. The [handover guide](docs/agents-and-delivery-handover.md) explains failed attempts and administrative recovery.

### 5. Keep track of money and trust

| Wallet and withdrawals | Baki · outstanding balances |
|:---:|:---:|
| [![Farmer wallet with balances and withdrawal controls](docs/assets/biponi/wallet.webp)](docs/assets/biponi/wallet.webp) | [![Buyer outstanding balance and payment reminder view](docs/assets/biponi/baki.webp)](docs/assets/biponi/baki.webp) |

**Payment terms.** Parties can agree on full advance, payment at delivery, a partial advance with a later balance, or payment by an agreed date. Baki (বাকি) records who owes what and supports reminders. The parties agree to the terms during negotiation.

**Settlement.** The checkout separates goods, applicable platform fees and delivery charges. Available methods depend on the order and deployment. The backend supports provider-verified bKash when configured and cash collection on eligible orders. Journals record settlement, refunds, payout holds and withdrawals. Administrators reconcile cash and process payouts. [Payment and settlement details](docs/payments.md).

**Reputation.** Participants can review eligible completed transactions, including the assigned driver. Reviews support photos, replies and reporting. Community badges reflect review history, while account verification is an agent decision. [View the reputation breakdown](docs/assets/biponi/reputation.webp).

**Finance and supplies.** [Partner resources](docs/assets/biponi/services.webp) link to BRAC information about agricultural loans, microfinance, savings, insurance, seeds and inputs. Applications and purchases take place with the provider.

### 6. Get help in Bangla

A farmer can say **“আমি ১০০ কেজি টমেটো বিক্রি করতে চাই”** (“I want to sell 100 kg of tomatoes”). The assistant identifies a listing request and can ask for missing details such as the price. The farmer can check those details before proceeding.

- **সহচরী** supports text and voice. Browser support and microphone permission determine which speech features are available. Numbered choices help users navigate supported menus.
- **Offline Demo** lets a signed-in farmer try a keypad phone interaction by dialing `90457` inside the simulator. This is a browser demonstration. It does not provide a public telephone or SMS service.
- **Human support** connects farmers to their district agent. Replies generate notifications and stay available in the help workspace.

### 7. Verify accounts and resolve problems

![Administrator dashboard showing work awaiting attention and operational counts](docs/assets/biponi/admin.webp)

Firebase phone verification establishes control of a number. District agents then review farmer accounts and Premium buyer requests within their assigned area. Farmers covered by the verification policy see a waiting screen until approval. Earlier accounts can be exempt under the configured cutoff. A rejection can include a reason for follow-up.

Agents inspect listing details and media, approve or reject posts and review recent activity. Administrators can invite, move or pause agents, review driver credentials, moderate reviews, investigate disputed orders, manage finance settings and inspect the audit trail.

## How Biponi makes recommendations

| Planning a harvest | Checking a price |
|:---:|:---:|
| [![Planting suggestions for land in Bogura](docs/assets/biponi/planting.webp)](docs/assets/biponi/planting.webp) | [![Paddy price range for Barisal Sadar](docs/assets/biponi/prices.webp)](docs/assets/biponi/prices.webp) |

### Which offers should a buyer combine?

The [bid optimizer](backend/src/services/optimize_bids.py) uses **mixed-integer linear programming (MILP)**. For each eligible bid, the solver decides whether to select it and how many whole kilograms to buy.

1. Calculate the unfilled quantity. Apply the buyer’s minimum rating and preference for including farmers without reviews.
2. Estimate travel between pickup and destination unions. The service uses openrouteservice where possible. It flags estimates when road data or geometry is missing.
3. Combine bid prices, distance-based delivery estimates and a fixed cost per pickup. Increasing the **alpha** setting reduces the weight given to rating differences.
4. Use SciPy’s MILP solver to cover the target within available supply, respecting bid quantities and supplier limits. The initial limits are five farmers and 50% per farmer, rounded up to the nearest kilogram. The model sets a minimum pickup of 50 kg or the bid’s permitted maximum, whichever is smaller. If a limit must be relaxed, the result explains why.

<details>
<summary>See the scoring formula and a worked example</summary>

For each eligible bid, Biponi calculates a score per kilogram. The inputs are price in BDT/kg, estimated road distance in km, a rating out of five and the buyer’s alpha setting from 0 to 1.

```text
delivery per kg = 6 × distance / 1000
adjusted cost per kg = (price + delivery per kg) × (1 + (1 − alpha) × (5 − rating) / 5)
total score = sum of (adjusted cost per kg × kg purchased) + 500 × number of selected bids
```

At the default alpha of 0.6, a farmer rated 4 out of 5 receives an 8% adjustment in the comparison. At alpha 1, only cost matters among eligible bids. If the buyer includes unrated farmers, the model uses 3.5 out of 5 for them. Each selected bid adds an estimated ৳500 pickup cost.

</details>

The rating adjustment guides selection. The buyer sees the actual bid prices and estimated logistics costs separately. Generating a recommendation does not accept any bid.

### What should a farmer plant or sell?

The [planting tool](frontend/src/lib/best-crops.ts) ranks crops by proximity to the planting season and typical district yield. It applies the farmer’s land area, expected price and spend to low, middle and high yield scenarios. The calculation assumes 33 decimals per bigha. Weather context comes from Open-Meteo. District averages cannot predict the outcome of one plot.

The [price advisor](frontend/src/lib/price-forcast.ts) reads a [bundled snapshot](frontend/public/data/price_forecasts.json) of **206 records across eight crops**. The snapshot has two distinct sources.

| Input | Coverage in this snapshot | How to read it |
|---|---|---|
| Bangladesh RTFP market series | 201 three-month records | A historical band around a reference price. Some commodities serve as proxies, such as rice for paddy. |
| AgriPriceBD | Five national 14-day records | A combination of three GRU runs and LightGBM for chickpea, cucumber, garlic, green chilli and sweet pumpkin. |

A buyer can compare today’s quote and an optional maximum target cost per kilogram with the forecast range. Check the reference date and market before using a range. These are dated estimates. The [training notebook export](Biponi_price.ipynb.txt) documents the model comparisons and forecast generation.

### How does the assistant understand Bangla?

The [farmer assistant](backend/src/routers/farmer_assistant_router.py) uses Gemini to interpret a request and extract structured fields. Its five operations cover crop selection, price guidance, listing creation, negotiation replies and bidding. The application checks returned fields against the available choices. Marketplace services enforce permissions and transaction rules.

## Business model and impact

**Who pays.** A buyer can pay a platform fee on an order. The finance settings also support a cash collection fee and farmer or driver commissions. Rates are configurable. For example, a buyer fee of 5% on ৳10,000 would add ৳500 before delivery, assuming no fixed fee. The live rate depends on the configured settings.

**How to expand.** Start in one district with recurring buyers, verified producers, an agent and drivers. Add neighbouring areas as repeat orders grow. Monitor how many requests receive bids, how long listing approval takes and what each additional pickup costs. A district with plenty of listings but few completed deliveries needs a different intervention from one with too little supply.

**SDG 2, Target 2.3 · Small-scale food producers’ income and market access.** Direct offers, group selling and visible transport costs give producers ways to reach buyers and compare their likely proceeds. A pilot should measure whether those opportunities improve outcomes.

| Pilot question | Measurement |
|---|---|
| Are farmers reaching more buyers? | Distinct buyers per active farmer and the share of published listings that result in a completed sale. |
| Are farmers keeping more of the sale price? | Compare net proceeds per unit after farmer-paid fees and transport with a local baseline for the same product, grade, season and area. |
| Can smaller lots reach larger orders? | Track participating farmers, kilograms contributed and the share of requested quantity filled across accepted bids. |
| Is delivery reliable? | Track time from pickup to verified handover, failed deliveries and disputes per 100 completed orders. |

These are proposed pilot measures. The walkthrough demonstrates the workflow. Establishing an income effect requires baseline and follow-up data.

## Architecture

```mermaid
flowchart TD
    UI["React web app · Bangla and English"] -->|Phone sign-in| Auth["Firebase Authentication"]
    UI -->|ID token and requests| API["FastAPI · authorization and validation"]
    API --> Trade["Listings, bids, orders and groups"]
    API --> Ops["Delivery, finance and reviews"]
    API --> AI["Assistant and bid matching"]
    Trade --> DB[("PostgreSQL and PostGIS")]
    Ops --> DB
    AI --> DB
    AI --> Services["Gemini and openrouteservice"]
    API --> Files["Supabase Storage or local media"]
    UI --> Data["Forecast and yield files, maps and weather"]
```

| Code | Responsibility |
|---|---|
| [Web routes](frontend/src/App.tsx) · [components](frontend/src/components) | Role-specific navigation, dashboards, maps, forms and bilingual interactions. |
| [API entry point](backend/src/main.py) · [routers](backend/src/routers) | Request handling, authentication dependencies and role checks. |
| [Services](backend/src/services) · [schemas](backend/src/schemas) | Business rules, input validation, calculations and response contracts. |
| [Models](backend/src/models) · [SQL history](backend/migrations) | Users and geography, listings and offers, orders and transport, journals and reviews. |
| [Data assets](frontend/public/data) · [seed tools](backend/seeds) | Forecasts, district yields, geographic lookups and catalogue setup. |

## Local setup

Use **Python 3.12**, **Node.js 24** with npm, and a dedicated PostgreSQL development database with PostGIS. The commands below use PowerShell from the repository root. A configured Firebase project is needed for phone sign-in.

> [!IMPORTANT]
> Start with a compatible development database containing the required schema, geography and catalogue. Ask a maintainer for a sanitized development snapshot if needed. Review [the SQL history](backend/migrations) before provisioning a new database. The directory includes preflight, rollback and destructive cleanup scripts, including `015_remove_extra_cols.sql`. Running every SQL file in sequence can delete data.

### 1. Install dependencies

```powershell
Set-Location backend
py -3.12 -m venv .venv312
.\.venv312\Scripts\python.exe -m pip install -r requirements-dev.txt
if (!(Test-Path .env)) { Copy-Item .env.example .env }
Set-Location ..\frontend
npm ci
if (!(Test-Path .env.local)) { Copy-Item .env.example .env.local }
Set-Location ..
```

### 2. Configure the two applications

| File | Settings |
|---|---|
| `backend/.env` | Set `DATABASE_URL`, `FIREBASE_PROJECT_ID` and `CORS_ORIGINS=http://localhost:5173`. Add **`OPEN_SOURCE_ROUTER_KEY`** with an openrouteservice API key. The current backend checks it at startup even though the example file omits it. |
| `frontend/.env.local` | Set `VITE_API_BASE_URL=http://127.0.0.1:8000`, the `VITE_FIREBASE_*` settings from the matching Firebase web app and `VITE_DEMO_MODE=false`. Enable phone authentication and allow the development host in Firebase. |

Keep database passwords, service credentials and private API keys on the server. Values prefixed with `VITE_` are visible to browsers.

<details>
<summary>Optional integrations and deployment settings</summary>

- **Assistant** — Set `GEMINI_API_KEY` and optionally `GEMINI_MODEL` on the backend.
- **Maps** — `ROUTING_OSRM_URL` enables road routes for tracking. Satellite tiles and attribution can be configured in the frontend. [Map settings](docs/milestone-6/SATELLITE_MAP.md).
- **Media** — Follow the [storage guide](docs/media.md) for photos, private attachments, buckets and signing credentials. Use persistent object storage on serverless hosts.
- **Payments** — Follow the [provider guide](docs/payments.md) for bKash sandbox credentials and return URLs. Leave provider payments disabled when credentials are unavailable.
- **Verification** — `FARMER_VERIFICATION_REQUIRED_SINCE` controls the registration cutoff. See [the verification policy](backend/src/core/verification.py).
- **External resources** — The [partner catalogue](frontend/src/lib/external-services.ts) lists destinations and optional URL overrides.

</details>

### 3. Run the API and web app

In one terminal, check the development schema and start the API.

```powershell
Set-Location backend
.\.venv312\Scripts\python.exe scripts/check_database_schema.py
.\.venv312\Scripts\python.exe -m uvicorn src.main:app --reload --host 127.0.0.1 --port 8000
```

In a second terminal, start the frontend from the repository root.

```powershell
Set-Location frontend
npm run dev
```

[Web application](http://localhost:5173/) · [API health](http://127.0.0.1:8000/health) · [Interactive API reference](http://127.0.0.1:8000/docs)

### 4. Run checks

```powershell
Set-Location frontend
npm test
npm run lint
npm run build
Set-Location ..\backend
.\.venv312\Scripts\python.exe -m pytest -q
```

PostgreSQL integration tests are opt-in. Set `BIPONI_PG_TEST_URL` only for a disposable local database ending in `_test` or `_it`. The [test harness](backend/tests/pg_support.py) drops tables.

## AI, data and third-party tools

| Area | Tools and source material |
|---|---|
| Development assistance | Lovable for early interface prototypes, Claude Code and GitHub Copilot for development and testing, ChatGPT for debugging, code assistance and documentation. |
| Language and interaction | Google Gemini via the Google Gen AI SDK, browser speech recognition, speech synthesis and media recording. |
| Analysis | SciPy and NumPy for optimization. The price notebook uses pandas, NumPy, PyTorch and LightGBM in Google Colab. Input series include Bangladesh RTFP and AgriPriceBD. |
| Geography | Leaflet, OpenStreetMap contributors, Esri World Imagery, geoBoundaries, openrouteservice, optional OSRM routing and Open-Meteo weather. [Historical data import policy](docs/milestone-6/HISTORICAL_DATA_SOURCES.md). |
| Web interface | React, TypeScript, Vite, Tailwind CSS, React Router, Radix UI, Lucide, Recharts and Zod. [Frontend dependencies](frontend/package.json). |
| Server and infrastructure | FastAPI, Uvicorn, SQLAlchemy, Pydantic, GeoAlchemy2, Shapely, PostgreSQL, PostGIS, Firebase Authentication, Supabase, Vercel and the optional bKash integration. [Backend dependencies](backend/requirements.txt). |
| Visual materials | Team-provided application screenshots and screen recording, prepared with ImageMagick and FFmpeg. GitHub renders the architecture diagram with Mermaid. The recording is shortened and muted. |

## Team

**Shohochari**

| Member | University | Department | Contribution |
|---|---|---|---|
| Sanonda Deb | BUET | CSE | Frontend and backend |
| Lamia Buruz | BUET | CSE | Frontend and backend |
| Niloy Das | BUET | CSE | Frontend and AI |
| Abu Sadman Sadaf | DU | IBA | Business and analytics |

**BUET** · Bangladesh University of Engineering and Technology &nbsp; **DU** · University of Dhaka

[MIT License](LICENSE) · [Open Biponi](https://biponi-phi.vercel.app/) · [Watch the walkthrough](docs/assets/biponi/tour.mp4)
