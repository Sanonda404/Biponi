import { lazy, Suspense } from "react";
import { Routes, Route, Link, Navigate } from "react-router-dom";
import { LanguageProvider } from "./components/language-context";
import { AccountLanguageSync } from "./components/guard/AccountLanguageSync";
import { ThemedToaster, ThemeProvider } from "./components/theme-provider";
import { PageLoading } from "./components/intelligence/PageLoading";
import {
  AdminAccess,
  EarnerAccess,
  GuestOnly,
  MarketplaceAccess,
  RegistrationOnly,
  TradeAccess,
  TransportAccess,
} from "./components/guard/auth-guards";
import { Outlet } from "react-router-dom";
import { MarketplacePage } from "./pages/MarketPlacePage";
import { LoginPage } from "./pages/LoginPage";
import { RegisterPage } from "./pages/RegisterPage";
import { ListingDetailPage } from "./pages/ListingDetailPage";
import { AccountSettingsPage } from "./pages/AccountSettingsPage";
import { FarmerDashboardPage } from "./pages/FarmerDashboardPage";
import { FarmersOnly } from "./components/guard/FarmersOnly";
import { ListingsPage } from "./pages/ListingPage";
import { NegotiationsPage } from "./pages/NegotiationsPage";
import { NegotiationPage } from "./pages/NegotiationPage";
import { OrdersPage } from "./pages/OrdersPage";
import { OrderPage } from "./pages/OrderPage";
import { SamplesPage } from "./pages/SamplesPage";
import { DeliveriesPage } from "./pages/DeliveriesPage";
import { TransportJobPage } from "./pages/TransportJobPage";
import { GroupDealsPage } from "./pages/GroupDealsPage";
import { GroupDealDetailPage } from "./pages/GroupDetailsPage";
import { ReputationPage } from "./pages/ReputationPage";
import { ReviewPage } from "./pages/ReviewPage";
import { AppLayout } from "./components/shell/AppShell";
import { ViewModeProvider } from "./components/shell/ViewModeProvider";
import { EmptyState } from "./components/kit/States";
import { Compass } from "lucide-react";
import { Button } from "./components/ui/button";
import { BuyerOnly } from "./components/guard/auth-guards";
import { CreateBuyRequestPage } from "./pages/CreateBuyRequestPage";
import { BuyRequestDetailPage } from "./pages/BuyRequestDetailPage";
import { FarmerCropsPage } from "./pages/FarmerCropsPage";
import { EligibleBuyRequestsPage } from "./pages/EligibleBuyRequestsPage";
import { MyBuyRequestsPage } from "./pages/MyBuyRequestsPage";
import CropRecommendationPage from "./pages/CropRecommendationPage";
import PriceAdvisor from "./pages/PriceAdvisorPage";
import { AgentOnly } from "./components/guard/AgentsOnly";
import { AgentDashboardPage } from "./pages/agent/AgentDashboardPage";
import { AgentFarmersPage } from "./pages/agent/AgentFarmersPage";
import { AgentMessagesPage } from "./pages/agent/AgentMessagesPage";
import { AgentReviewListingsPage } from "./pages/agent/AgentReviewListingPage";
import { AgentActivityPage } from "./pages/agent/AgentActivityPage";
import { FarmerHelpPage } from "./pages/FarmerHelpPage";
import { GuestMarketHub } from "./pages/GuestMarketHub";
import { useAuth } from "./hooks/use-auth";

// Milestone 7: the moderation dashboard is only for moderators; load it on demand.
const AdminReviewsPage = lazy(() =>
  import("./pages/AdminReviewsPage").then((m) => ({
    default: m.AdminReviewsPage,
  })),
);

// Payments (migration 009): loaded on demand, like the other role-specific pages.
const CheckoutPage = lazy(() =>
  import("./pages/CheckoutPage").then((m) => ({ default: m.CheckoutPage })),
);
const BkashReturnPage = lazy(() =>
  import("./pages/BkashReturnPage").then((m) => ({
    default: m.BkashReturnPage,
  })),
);
const PaymentsPage = lazy(() =>
  import("./pages/PaymentsPage").then((m) => ({ default: m.PaymentsPage })),
);
const SuppliesFinancePage = lazy(() =>
  import("./pages/SuppliesFinancePage").then((m) => ({ default: m.SuppliesFinancePage })),
);
// Migration 017: individual farmers and registered farms, verified by their district agent.
const MyVerificationPage = lazy(() =>
  import("./pages/MyVerificationPage").then((m) => ({ default: m.MyVerificationPage })),
);
const VerificationQueuePage = lazy(() =>
  import("./pages/verification/VerificationQueuePage").then((m) => ({ default: m.VerificationQueuePage })),
);
const VerificationReviewPage = lazy(() =>
  import("./pages/verification/VerificationReviewPage").then((m) => ({ default: m.VerificationReviewPage })),
);
const WalletPage = lazy(() =>
  import("./pages/WalletPage").then((m) => ({ default: m.WalletPage })),
);
// Migration 011: administrators review new listings from districts without an agent.
const AdminListingReviewPage = lazy(() =>
  import("./pages/AdminListingReviewPage").then((m) => ({
    default: m.AdminListingReviewPage,
  })),
);
// Migration 012: the admin workspace (dashboard, people, moderation, orders, audit).
const AdminDashboardPage = lazy(() =>
  import("./pages/AdminDashboardPage").then((m) => ({
    default: m.AdminDashboardPage,
  })),
);
const AdminUsersPage = lazy(() =>
  import("./pages/AdminUsersPage").then((m) => ({ default: m.AdminUsersPage })),
);
const AdminDriversPage = lazy(() =>
  import("./pages/AdminDriversPage").then((m) => ({
    default: m.AdminDriversPage,
  })),
);
const AdminAgentsPage = lazy(() =>
  import("./pages/AdminAgentsPage").then((m) => ({
    default: m.AdminAgentsPage,
  })),
);
const AdminOrdersPage = lazy(() =>
  import("./pages/AdminOrdersPage").then((m) => ({
    default: m.AdminOrdersPage,
  })),
);
const AdminDisputesPage = lazy(() =>
  import("./pages/AdminDisputesPage").then((m) => ({
    default: m.AdminDisputesPage,
  })),
);
const AdminAuditPage = lazy(() =>
  import("./pages/AdminAuditPage").then((m) => ({ default: m.AdminAuditPage })),
);
const BakiPage = lazy(() =>
  import("./pages/BakiPage").then((m) => ({ default: m.BakiPage })),
);
const AdminBakiPage = lazy(() =>
  import("./pages/BakiPage").then((m) => ({ default: m.AdminBakiPage })),
);
const AdminFinancePage = lazy(() =>
  import("./pages/AdminFinancePage").then((m) => ({
    default: m.AdminFinancePage,
  })),
);

// Milestone 6: the maps and charts load only when the page is opened.
const AgriculturalIntelligencePage = lazy(() =>
  import("./pages/AgriculturalIntelligencePage").then((m) => ({
    default: m.AgriculturalIntelligencePage,
  })),
);

function NotFoundPage() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4">
      <EmptyState
        className="w-full max-w-md border-solid"
        icon={<Compass />}
        title="Page not found"
        body="The page you're looking for doesn't exist or has been moved."
        action={
          <Button asChild>
            <Link to="/">Go home</Link>
          </Button>
        }
      />
    </div>
  );
}

function HomeRoute() {
  const { state } = useAuth();

  if (state.status == "loading") return <PageLoading />;

  // Signed-out visitor: show GuestMarketHub
  if (state.status == "unauthenticated") return <GuestMarketHub />;

  // Signed-in marketplace user: show MarketplacePage inside AppLayout
  return <Outlet />;
}

export default function App() {
  return (
    <ThemeProvider>
      <LanguageProvider>
        {/* The signed-in account's language wins at every sign-in; header switches are saved to it. */}
        <AccountLanguageSync />
        <ViewModeProvider>
          <ThemedToaster />
          <Routes>
            <Route path="/" element={<HomeRoute />}>
              <Route element={<MarketplaceAccess />}>
                <Route element={<AppLayout />}>
                  <Route index element={<MarketplacePage />} />
                </Route>
              </Route>
            </Route>

            {/* District Agent workspace: the same app shell as every other role (agent menu) */}
            <Route element={<AgentOnly />}>
              <Route element={<AppLayout />}>
                <Route path="/agent" element={<AgentDashboardPage />} />
                <Route path="/agent/farmers" element={<AgentFarmersPage />} />
                <Route
                  path="/agent/verifications"
                  element={
                    <Suspense fallback={<PageLoading />}>
                      <VerificationQueuePage scope="agent" />
                    </Suspense>
                  }
                />
                <Route
                  path="/agent/verifications/:userId"
                  element={
                    <Suspense fallback={<PageLoading />}>
                      <VerificationReviewPage scope="agent" />
                    </Suspense>
                  }
                />
                <Route path="/agent/listings" element={<AgentReviewListingsPage />} />
                <Route path="/agent/messages" element={<AgentMessagesPage />} />
                <Route path="/agent/activity" element={<AgentActivityPage />} />
              </Route>
              {/* No catch-all here: it would outrank the not-found page below for everyone.
                  Signed-in agents who open a marketplace page are sent to /agent by MarketplaceAccess. */}
            </Route>

            {/* Verified phone, no Biponi account yet */}
            <Route element={<RegistrationOnly />}>
              <Route path="/register" element={<RegisterPage />} />
            </Route>
            {/* Registered farmers, buyers and drivers; provides the marketplace state. Every page sits
            inside one persistent app shell (role-aware navigation, page transitions). */}
            <Route element={<MarketplaceAccess />}>
              {/* Farmer AI services */}
              <Route element={<AppLayout />}>
                {/* Milestone 6: real data replaces the demo crop map; old links land on the new page */}
                <Route
                  path="/agricultural-intelligence"
                  element={
                    <Suspense fallback={<PageLoading />}>
                      <AgriculturalIntelligencePage />
                    </Suspense>
                  }
                />
                <Route
                  path="/crop-map"
                  element={<Navigate to="/agricultural-intelligence" replace />}
                />
                <Route path="/account" element={<AccountSettingsPage />} />
                {/* Milestone 7: own reputation and single reviews (farmers, buyers and drivers; the backend checks each review) */}
                <Route path="/reputation" element={<ReputationPage />} />
                <Route path="/reviews/:reviewId" element={<ReviewPage />} />
                {/* Shared by buyers and farmers: each sees only their own records (enforced by the backend) */}
                <Route element={<TradeAccess />}>
                  {/* Buyers: the listing with offer, sample and order actions. Farmers: their own
                  listing's earnings, orders and negotiations (others' listings answer not found). */}
                  <Route
                    path="/listings/:listingId"
                    element={<ListingDetailPage />}
                  />
                  <Route path="/negotiations" element={<NegotiationsPage />} />
                  <Route path="/orders" element={<OrdersPage />} />
                  <Route
                    path="/negotiations/:threadId"
                    element={<NegotiationPage />}
                  />
                  <Route path="/orders/:orderId" element={<OrderPage />} />
                  {/* Payments: the backend allows buyers only (checkout, bKash return, payment list). */}
                  <Route
                    path="/orders/:orderId/checkout"
                    element={
                      <Suspense fallback={<PageLoading />}>
                        <CheckoutPage />
                      </Suspense>
                    }
                  />
                  <Route
                    path="/payments/bkash/return"
                    element={
                      <Suspense fallback={<PageLoading />}>
                        <BkashReturnPage />
                      </Suspense>
                    }
                  />
                  <Route
                    path="/payments"
                    element={
                      <Suspense fallback={<PageLoading />}>
                        <PaymentsPage />
                      </Suspense>
                    }
                  />
                  {/* Outstanding balances (বাকি) under agreed payment terms: buyers and farmers */}
                  <Route
                    path="/baki"
                    element={
                      <Suspense fallback={<PageLoading />}>
                        <BakiPage />
                      </Suspense>
                    }
                  />
                  <Route path="/deliveries" element={<DeliveriesPage />} />
                  <Route path="/group-deals" element={<GroupDealsPage />} />
                  {/* One selling or buying group (notifications link here); the backend checks access */}
                  <Route
                    path="/group-deals/:mode/:groupId"
                    element={<GroupDealDetailPage />}
                  />
                  <Route
                    path="/buy-requests/:requestId"
                    element={<BuyRequestDetailPage></BuyRequestDetailPage>}
                  ></Route>
                </Route>
                {/* Deliveries (Milestone 5): buyers, farmers and drivers; the backend checks each job */}
                <Route element={<TransportAccess />}>
                  <Route
                    path="/transport/:jobId"
                    element={<TransportJobPage />}
                  />
                  <Route path="/samples" element={<SamplesPage />} />
                </Route>
                {/* Wallet: farmers and drivers (earnings, withdrawals, cash on delivery) */}
                <Route element={<EarnerAccess />}>
                  <Route
                    path="/wallet"
                    element={
                      <Suspense fallback={<PageLoading />}>
                        <WalletPage />
                      </Suspense>
                    }
                  />
                </Route>
                {/* Farmers only (others go home) */}
                <Route
                  path="/farmer-dashboard"
                  element={
                    <FarmersOnly>
                      <FarmerDashboardPage />
                    </FarmersOnly>
                  }
                />
                <Route
                  path="/listings"
                  element={
                    <FarmersOnly>
                      <ListingsPage />
                    </FarmersOnly>
                  }
                />
                <Route
                  path="/crops"
                  element={
                    <FarmersOnly>
                      <FarmerCropsPage />
                    </FarmersOnly>
                  }
                ></Route>
                <Route
                  path="/buy-demands/eligible"
                  element={
                    <FarmersOnly>
                      <EligibleBuyRequestsPage />
                    </FarmersOnly>
                  }
                ></Route>
                {/* Older links (in-page buttons, DashboardNavbar defaults) still use these paths:
                    send them to the pages that exist instead of a missing page. */}
                <Route
                  path="/buy-requests/eligible"
                  element={<Navigate to="/buy-demands/eligible" replace />}
                />
                <Route
                  path="/buy-requests/eligibles"
                  element={<Navigate to="/buy-demands/eligible" replace />}
                />
                <Route
                  path="/farmer-crops"
                  element={<Navigate to="/crops" replace />}
                />
                <Route
                  path="/help"
                  element={<FarmerHelpPage></FarmerHelpPage>}
                />
                {/* A farmer's own verification: status, details, documents, change to a farm */}
                <Route
                  path="/verification"
                  element={
                    <FarmersOnly>
                      <Suspense fallback={<PageLoading />}>
                        <MyVerificationPage />
                      </Suspense>
                    </FarmersOnly>
                  }
                />
                {/* Partner services (BRAC): links to their official pages, farmers only */}
                <Route
                  path="/supplies-finance"
                  element={
                    <FarmersOnly>
                      <Suspense fallback={<PageLoading />}>
                        <SuppliesFinancePage />
                      </Suspense>
                    </FarmersOnly>
                  }
                />
                <Route
                  path="/crop-reco"
                  element={
                    <FarmersOnly>
                      <CropRecommendationPage />
                    </FarmersOnly>
                  }
                />

                <Route
                  path="/price-advisor"
                  element={
                    <FarmersOnly>
                      <PriceAdvisor />
                    </FarmersOnly>
                  }
                />
              </Route>
              {/*Buyer's only*/}
              <Route element={<BuyerOnly />}>
                <Route
                  path="/buy-requests/new"
                  element={<CreateBuyRequestPage></CreateBuyRequestPage>}
                ></Route>
                <Route
                  path="/buy-requests"
                  element={<MyBuyRequestsPage></MyBuyRequestsPage>}
                ></Route>
              </Route>
            </Route>
            {/* Milestone 7: review moderation (admin accounts only; the backend checks every request) */}
            <Route element={<AdminAccess />}>
              <Route element={<AppLayout />}>
                <Route
                  path="/admin"
                  element={
                    <Suspense fallback={<PageLoading />}>
                      <AdminDashboardPage />
                    </Suspense>
                  }
                />
                <Route
                  path="/admin/verifications"
                  element={
                    <Suspense fallback={<PageLoading />}>
                      <VerificationQueuePage scope="admin" />
                    </Suspense>
                  }
                />
                <Route
                  path="/admin/verifications/:userId"
                  element={
                    <Suspense fallback={<PageLoading />}>
                      <VerificationReviewPage scope="admin" />
                    </Suspense>
                  }
                />
                <Route
                  path="/admin/users"
                  element={
                    <Suspense fallback={<PageLoading />}>
                      <AdminUsersPage />
                    </Suspense>
                  }
                />
                <Route
                  path="/admin/drivers"
                  element={
                    <Suspense fallback={<PageLoading />}>
                      <AdminDriversPage />
                    </Suspense>
                  }
                />
                <Route
                  path="/admin/agents"
                  element={
                    <Suspense fallback={<PageLoading />}>
                      <AdminAgentsPage />
                    </Suspense>
                  }
                />
                <Route
                  path="/admin/orders"
                  element={
                    <Suspense fallback={<PageLoading />}>
                      <AdminOrdersPage />
                    </Suspense>
                  }
                />
                <Route
                  path="/admin/disputes"
                  element={
                    <Suspense fallback={<PageLoading />}>
                      <AdminDisputesPage />
                    </Suspense>
                  }
                />
                <Route
                  path="/admin/audit"
                  element={
                    <Suspense fallback={<PageLoading />}>
                      <AdminAuditPage />
                    </Suspense>
                  }
                />
                <Route
                  path="/admin/baki"
                  element={
                    <Suspense fallback={<PageLoading />}>
                      <AdminBakiPage />
                    </Suspense>
                  }
                />
                <Route
                  path="/admin/finance"
                  element={
                    <Suspense fallback={<PageLoading />}>
                      <AdminFinancePage />
                    </Suspense>
                  }
                />
                <Route
                  path="/admin/reviews"
                  element={
                    <Suspense fallback={<PageLoading />}>
                      <AdminReviewsPage />
                    </Suspense>
                  }
                />
                <Route
                  path="/admin/listings"
                  element={
                    <Suspense fallback={<PageLoading />}>
                      <AdminListingReviewPage />
                    </Suspense>
                  }
                />
              </Route>
            </Route>
            <Route path="*" element={<NotFoundPage />} />

            {/* Signed-out visitors only */}
            <Route element={<GuestOnly />}>
              <Route path="/login" element={<LoginPage />} />
            </Route>
          </Routes>
        </ViewModeProvider>
      </LanguageProvider>
    </ThemeProvider>
  );
}
