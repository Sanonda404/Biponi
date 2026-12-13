// Prints the trade fixtures (src/lib/trade-fixtures.ts) as JSON, grouped by the backend
// response model each one stands for. backend/tests/test_trade_fixtures.py runs this
// and checks every fixture against the Pydantic models, so the example data the farmer
// and buyer screens are built on cannot drift from the real API.
// Usage (from frontend/): node tests/support/dump-trade-fixtures.mjs
import "./tsx-hooks.mjs";

const fx = await import("../../src/lib/trade-fixtures.ts");

process.stdout.write(
  JSON.stringify({
    ThreadDetail: [fx.fixtureThreadBuyer, fx.fixtureThreadFarmer, fx.fixtureThreadAgreed],
    ThreadOut: [fx.asThread(fx.fixtureThreadBuyer)],
    OrderOut: [fx.fixtureOrder, fx.fixtureOrderCancelled],
    MessageOut: fx.fixtureMessages,
    SampleOut: [fx.fixtureSampleBuyer, fx.fixtureSampleFarmer],
    TradeSummary: [fx.fixtureSummaryBuyer, fx.fixtureSummaryFarmer],
    ListingActivity: [fx.fixtureActivity],
    FarmerListing: [fx.fixtureFarmerListing, fx.fixturePieceListing],
    FarmerPhotoList: [fx.fixturePhotos],
    UploadPolicy: [fx.fixtureUploadPolicy],
    MyLocation: [fx.fixtureMyLocation],
  }),
);
