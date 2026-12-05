# Biponi

**Biponi** is a three-sided agricultural marketplace connecting **farmers**, **buyers**, and **drivers**. It is available both in **Bangla and English**. Built for **Aethermind 2026**, Biponi focuses on transparent market discovery, direct negotiation, sample trials, pooled group buying and selling, and shared delivery tracking. Our mail goal is to remove middleman completely from agricultural sector.

---

## Core Ecosystem & Roles

* **Farmers:** Manage crop listings, check market trends and fair-price hints, negotiate directly, join **group selling** pools to combine harvests for stronger bargaining power, and interact via app, SMS, number prompts, or Bangla voice AI.
* **Buyers (Shops, Retailers, Restaurants & Traders):** Explore regional availability and product posts, request sample batches before larger orders, negotiate directly, join **group buying** pools to combine demand for better unit rates, and track deliveries.
* **Drivers:** View pickup and drop-off details, negotiate transport arrangements, take shared multi-stop routes to increase earnings per trip while lowering per-user transport costs, and update live delivery progress at **0%, 25%, 50%, 75%, and completion**.

---

## How Biponi Works

### 1. Low-Friction Access & Bangla Voice Assistant
* Users can access Biponi in **Bangla or English** through a lightweight web/mobile interface, basic SMS, simple number-based prompts, or a **Bangla voice AI assistant** that listens, speaks, and converses in Bangla.
* Passwordless sign-in via **Firebase Phone OTP** removes password friction for everyday users.

### 2. AI Market Insights & Interactive Crop Maps
* **Market Analysis & Price Guidance:** Historical and active market data (`pandas`, `Prophet`, and an LLM) power price trends and plain-language fair-price hints.
* **Administrative & Satellite Map Views:** Users can filter crop data by **district, upazila, or union** across **administrative** and **satellite** map systems (with three map views each), using a **red-to-white availability scale**, separate **current availability vs. confirmed trade** views, **Top 5 district** comparisons, and **2025 historical data**, paired with product posts directly beneath the map.

### 3. Direct Orders, Samples & Negotiation
* Farmers post crop listings with quantity, quality details, asking price, and pickup windows.
* Buyers browse matching listings, optionally request a **sample batch**, and negotiate price, quantity, and transport terms directly.
* Once confirmed, transport is coordinated or assigned and tracked along **0%, 25%, 50%, 75%, and completion** milestones before payout and ratings.

### 4. Group Buying & Group Selling
* **Group Selling:** Nearby farmers pool smaller harvests into a larger lot to negotiate stronger prices with buyers and share pickup transport.
* **Group Buying:** Smaller buyers pool demand to reach order sizes or combine purchases for better per-unit pricing and shared delivery.
* Clustering and route planning (`K-means` and `Google OR-Tools`) group nearby participants and optimize shared routes, with split settlement based on each member's share.

---

## Planned Architecture & Tech Stack

> **Current Status Note:** Mock UI flows were prototyped using **Lovable AI**, and external third-party API tools are not integrated into this mock UI build. The stack below represents the planned architecture for Biponi:

* **Frontend & Access Layer:** React PWA + Tailwind CSS, SMS & voice call workflows, number-based interaction prompts, and Bangla speech-to-text / text-to-speech (`Whisper` STT + `Google TTS`).
* **Backend & Auth:** `Python FastAPI` for listings, negotiations, orders, group deals, ratings, and badges, paired with `Firebase Auth` (Phone OTP) and `Firebase Cloud Messaging` (real-time notifications).
* **Smart Services:** `pandas`, `Prophet`, and LLM API for market trend analysis and plain-language hints; `OpenStreetMap` + `Leaflet` for interactive map visualization; `K-means` + `Google OR-Tools` for grouping and shared route optimization.
* **Database & Hosting:** `Supabase` (`PostgreSQL` + `PostGIS` + `Storage`) for relational/geospatial data and media, deployed on `Vercel` and `Render` free tiers for early prototyping.
