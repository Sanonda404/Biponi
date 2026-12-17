// The admin dashboard's "Needs your attention" list, built from the real dashboard figures
// (GET /api/admin/dashboard). Kept out of the page so it can be tested without a browser.
import {
  ClipboardCheck,
  Gavel,
  HandCoins,
  KeyRound,
  Landmark,
  MapPinned,
  RotateCcw,
  ShieldCheck,
  Truck,
  UserPlus,
} from "lucide-react";
import { createElement as h } from "react";
import type { AttentionItem } from "../components/admin/AdminKit";
import type { Dashboard } from "./admin-api";

/** The work waiting for an admin, from the dashboard figures (most urgent first). */
export function attentionItems(d: Dashboard): AttentionItem[] {
  return [
    { id: "disputes", count: d.disputes_open, label: "Open disputes", action: "Investigate and decide",
      to: "/admin/disputes", priority: 100, icon: h(Gavel) },
    { id: "deliveries", count: d.deliveries_need_help ?? 0, label: "Deliveries stuck on a locked code",
      action: "Help the driver and the buyer finish the handover", to: "/admin/orders?status=in_transit", priority: 95,
      icon: h(KeyRound) },
    { id: "refunds", count: d.refunds_pending ?? 0, label: "Refunds to process", action: "Approve, send or retry",
      to: "/admin/finance?tab=refunds", priority: 90, icon: h(RotateCcw) },
    { id: "withdrawals", count: d.withdrawals_pending, label: "Withdrawals waiting for approval",
      action: "Check and pay out", to: "/admin/finance?tab=payouts", priority: 85, icon: h(Landmark) },
    { id: "listings", count: d.listings_pending, label: "Listings waiting for review",
      action: "Approve or reject them", to: "/admin/listings", priority: 80, icon: h(ClipboardCheck) },
    { id: "drivers", count: d.drivers_pending, label: "Drivers waiting for verification",
      action: "Check their documents", to: "/admin/drivers?status=pending", priority: 75, icon: h(Truck) },
    { id: "reviews", count: d.reviews_reported, label: "Reported reviews", action: "Moderate them",
      to: "/admin/reviews", priority: 70, icon: h(ShieldCheck) },
    { id: "overdue", count: d.overdue_orders, label: "Overdue baki payments", action: "Follow up with the buyers",
      to: "/admin/orders?payment=baki", priority: 65, icon: h(HandCoins) },
    { id: "uncovered", count: d.districts_without_agent, label: "Districts without an active agent",
      action: "Their listings wait for an admin. Appoint an agent", to: "/admin/agents", priority: 40, icon: h(MapPinned) },
    { id: "invited", count: d.agents_awaiting_sign_in ?? 0, label: "Agents who have not signed in yet",
      action: "Remind them to sign in with their phone number", to: "/admin/agents?view=agents", priority: 30,
      icon: h(UserPlus) },
  ];
}
