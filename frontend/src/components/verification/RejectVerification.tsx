// Agents: "not approved" with a reason. The account stays unverified (never suspended); its holder
// is notified with the reason and stays in the pending list for a later check.
import { useState } from "react";
import { Loader2, XCircle } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { districtAgentApi } from "../../api/districtAgentApi";
import { ApiError } from "../../lib/api";

export function RejectVerification({ userId }: { userId: string }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  if (!open) {
    return (
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
        <XCircle className="size-4" aria-hidden />
        {t("Reject")}
      </Button>
    );
  }
  async function send() {
    if (reason.trim().length < 3 || busy) return;
    setBusy(true);
    try {
      await districtAgentApi.rejectVerification(userId, reason.trim());
      toast.success(t("The account holder has been told why."));
      setOpen(false);
      setReason("");
    } catch (error) {
      toast.error(t(error instanceof ApiError ? error.message : "Could not send the rejection."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="w-full space-y-2">
      <label className="block text-sm font-medium">
        {t("Reason (shown to the account holder)")}
        <textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={2}
          maxLength={500}
          className="mt-1 w-full rounded-xl border bg-background px-3 py-2 text-sm font-normal"
        />
      </label>
      <div className="flex gap-2">
        <Button type="button" size="sm" variant="destructive" disabled={busy || reason.trim().length < 3} onClick={() => void send()}>
          {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
          {t("Send rejection")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          {t("Cancel")}
        </Button>
      </div>
    </div>
  );
}
