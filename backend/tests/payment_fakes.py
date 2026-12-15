"""A fake bKash for automated tests: no network, no credentials, no real money.

It behaves like Tokenized Checkout as far as the backend can tell: a session per create,
an "approval" step that stands in for the buyer entering PIN and OTP on bKash's own page,
execute-once semantics (a second execute answers 2062), query, and refunds. Switches let a
test make bKash time out, decline, report a wrong amount, or replay a transaction id.
"""

from __future__ import annotations

import itertools
from decimal import Decimal

from src.services.payment_provider import (
    CheckoutSession,
    ProviderError,
    ProviderPayment,
    ProviderRefund,
)


class FakeBkash:
    name = "bkash"

    def __init__(self):
        self._ids = itertools.count(1)
        self.sessions: dict[str, dict] = {}
        self.calls: list[tuple[str, str]] = []
        # switches
        self.create_error: str | None = None        # "timeout" | "rejected"
        self.execute_error: str | None = None       # "timeout" | "unavailable"
        self.query_error: str | None = None
        self.decline = False                       # execute answers failed
        self.amount_override: Decimal | None = None
        self.trx_override: str | None = None
        self.refund_error: str | None = None       # "timeout" | "rejected"
        self.refunds: list[dict] = []

    # -- test helpers -----------------------------------------------------------
    def approve(self, payment_id: str) -> None:
        """The buyer entered PIN and OTP on bKash's page (Biponi never sees them)."""
        self.sessions[payment_id]["approved"] = True

    def _payment(self, pid: str, status: str, **extra) -> ProviderPayment:
        s = self.sessions[pid]
        return ProviderPayment(
            status=status, provider_payment_id=pid, trx_id=s.get("trx"),
            amount=self.amount_override if self.amount_override is not None else s["amount"],
            currency="BDT", invoice=s["invoice"], payer_account="017*****678", raw={"transactionStatus": status},
            **extra,
        )

    # -- provider interface -------------------------------------------------------
    def create_payment(self, *, amount, invoice, payer_reference, callback_url):
        self.calls.append(("create", invoice))
        if self.create_error:
            raise ProviderError(self.create_error, "fake create failure", code="9999")
        pid = f"TR{next(self._ids):010d}"
        self.sessions[pid] = {"amount": Decimal(amount), "invoice": invoice, "approved": False,
                              "executed": False, "trx": None, "callback": callback_url}
        return CheckoutSession(provider_payment_id=pid, redirect_url=f"https://sandbox.fake-bkash.test/pay/{pid}",
                               raw={"paymentID": pid, "transactionStatus": "Initiated"})

    def execute_payment(self, provider_payment_id):
        self.calls.append(("execute", provider_payment_id))
        s = self.sessions[provider_payment_id]
        if self.execute_error:
            if s["approved"] and not s["executed"] and self.execute_error == "timeout":
                # The request reached bKash and was executed, but the answer was lost.
                s["executed"], s["trx"] = True, self.trx_override or f"TRX{provider_payment_id[-6:]}"
            raise ProviderError(self.execute_error, "fake execute failure")
        if s["executed"]:
            return ProviderPayment(status="failed", provider_payment_id=provider_payment_id, error_code="2062",
                                   raw={"externalCode": "2062"})
        if self.decline or not s["approved"]:
            return ProviderPayment(status="failed", provider_payment_id=provider_payment_id, error_code="2056",
                                   raw={"externalCode": "2056"})
        s["executed"], s["trx"] = True, self.trx_override or f"TRX{provider_payment_id[-6:]}"
        return self._payment(provider_payment_id, "completed")

    def query_payment(self, provider_payment_id):
        self.calls.append(("query", provider_payment_id))
        if self.query_error:
            raise ProviderError(self.query_error, "fake query failure")
        s = self.sessions[provider_payment_id]
        if s["executed"]:
            return self._payment(provider_payment_id, "completed")
        return ProviderPayment(status="pending", provider_payment_id=provider_payment_id,
                               raw={"transactionStatus": "Initiated"})

    def refund(self, *, provider_payment_id, trx_id, amount, reason, sku):
        self.calls.append(("refund", provider_payment_id))
        if self.refund_error:
            raise ProviderError(self.refund_error, "fake refund failure", code="2071")
        self.refunds.append({"payment": provider_payment_id, "trx": trx_id, "amount": Decimal(amount)})
        return ProviderRefund(status="completed", refund_trx_id=f"RF{len(self.refunds):06d}",
                              raw={"refundTransactionStatus": "Completed"})

    def refund_status(self, *, provider_payment_id, trx_id):
        self.calls.append(("refund_status", provider_payment_id))
        done = [r for r in self.refunds if r["payment"] == provider_payment_id]
        if done:
            return ProviderRefund(status="completed", refund_trx_id=f"RF{len(self.refunds):06d}")
        return ProviderRefund(status="failed", error_code="2072")
