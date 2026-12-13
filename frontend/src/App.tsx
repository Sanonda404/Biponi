import { Routes, Route, Link } from "react-router-dom";
import { LanguageProvider } from "./components/language-context";
import {
  GuestOnly,
  MarketplaceAccess,
  RegistrationOnly,
} from "./components/guard/auth-guards";
import { MarketplacePage } from "./pages/MarketPlacePage";
import { CropMapPage } from "./pages/CropMapPage";
import { LoginPage } from "./pages/LoginPage";
import { RegisterPage } from "./pages/RegisterPage";
import { FarmerDashboardPage } from "./pages/FarmerDashboardPage";
import { FarmersOnly } from "./components/guard/FarmersOnly";
import { ListingsPage } from "./pages/ListingPage";

function NotFoundPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">
          Page not found
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <LanguageProvider>
      <Routes>
        {/* Signed-out visitors only */}
        <Route element={<GuestOnly />}>
          <Route path="/login" element={<LoginPage />} />
        </Route>
        {/* Verified phone, no Biponi account yet */}
        <Route element={<RegistrationOnly />}>
          <Route path="/register" element={<RegisterPage />} />
        </Route>
        {/* Registered farmers, buyers and drivers; provides the marketplace state */}
        <Route element={<MarketplaceAccess />}>
          <Route path="/" element={<MarketplacePage />} />
          <Route path="/crop-map" element={<CropMapPage />} />
        </Route>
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
              <ListingsPage/>
            </FarmersOnly>
          }
        />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </LanguageProvider>
  );
}
