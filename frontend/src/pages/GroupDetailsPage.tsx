import { useParams } from "react-router-dom";
import { useAuth } from "../hooks/use-auth";
import { GroupDetailPanel } from "../components/group-deals/GroupDetailPanel";
import { TradePageFrame } from "../components/trade/TradePageFrame";
import type { GroupDealMode } from "../types/groupDeals";

export function GroupDealDetailPage() {
  const { mode, groupId } = useParams<{ mode: string; groupId: string }>();
  const { state: authState } = useAuth();

  const currentUserId =
    authState.status === "authenticated" ? authState.user.user_id : null;
  const role = authState.status === "authenticated" ? authState.user.role : null;

  const dealMode: GroupDealMode = mode === "buy" ? "buy" : "sell";
  // Farmers join selling groups, buyers join buying groups (the server enforces the same).
  const canJoin = dealMode === "sell" ? role === "farmer" : role === "buyer";

  return (
    <TradePageFrame
      title={dealMode === "sell" ? "Group Sell Pool Details" : "Group Buy Pool Details"}
      back={{
        to: "/group-deals",
        label: "Back to group deals",
      }}
    >
      {groupId ? (
        <GroupDetailPanel
          mode={dealMode}
          groupId={groupId}
          currentUserId={currentUserId}
          canJoin={canJoin}
        />
      ) : null}
    </TradePageFrame>
  );
}