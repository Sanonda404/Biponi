"""An HTTP-level stand-in for the bKash Tokenized Checkout v2 SANDBOX, for automated tests.

Unlike tests/payment_fakes.FakeBkash (which replaces the whole provider), this answers the real
HTTP requests that src/services/payment_provider.BkashProvider sends, through
httpx.MockTransport. The tests therefore exercise the real client: headers, token grant and
refresh, request bodies, response parsing and error codes. Shapes follow developer.bka.sh (v2):
paymentId / trxId / transactionStatus / merchantInvoiceNumber (merchantInvoice in the query),
errors as externalCode + errorMessageEn.

No network, no credentials, no real money. The "customer" steps stand in for what the buyer
does on bKash's own page (wallet number, OTP and PIN): Biponi never sees those.
"""

from __future__ import annotations

import itertools
import json
from decimal import Decimal

import httpx

PREFIX = "/v2/tokenized-checkout"
BASE = "https://tokenized.sandbox.bka.test" + PREFIX
CREDS = ("sandbox-user", "sandbox-pass", "sandbox-app-key", "sandbox-app-secret")

# Wallet outcomes in this double (what the sandbox's special test wallets simulate).
WALLET_OK = "01700000001"
WALLET_INSUFFICIENT = "01700000002"  # execute answers 2023 Insufficient Balance
WALLET_DEBIT_BLOCK = "01700000003"   # execute refused (HTTP 400) with 2037: account blocked for payments


class BkashSandboxDouble:
    def __init__(self, *, accept: str = "raw"):
        self.accept = accept                 # which Authorization form is accepted: "raw" | "bearer" | "any"
        self.grant_fails = False             # grant-token answers 9999 (wrong credentials)
        self.execute_times_out = False       # execute reaches bKash and runs, but the answer is lost
        self.execute_still_running = False   # execute reaches bKash, which is still processing it
                                             # when our client gives up (finish_execution ends it)
        self._ids = itertools.count(1)
        self._tokens = itertools.count(1)
        self.valid_tokens: set[str] = set()
        self.sessions: dict[str, dict] = {}
        self.refunds: list[dict] = []
        self.requests: list[tuple[str, dict]] = []

    # -- what the buyer does on bKash's page ---------------------------------------
    def customer_pays(self, payment_id: str, wallet: str = WALLET_OK) -> None:
        self.sessions[payment_id]["wallet"] = wallet

    def finish_execution(self, payment_id: str) -> None:
        """bKash completes an execute that was still running: the money is captured."""
        s = self.sessions[payment_id]
        s["state"], s["trx"] = "Completed", f"TRX{payment_id[-8:]}"

    def expire_tokens(self) -> None:
        self.valid_tokens.clear()

    # -- transport -------------------------------------------------------------------
    def __call__(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path.removeprefix(PREFIX)
        body = json.loads(request.content or b"{}")
        self.requests.append((path, body))
        if path in ("/auth/grant-token", "/auth/refresh-token"):
            return self._token(request, path, body)
        if not self._authorised(request):
            return httpx.Response(401, json={"statusCode": "2079", "statusMessage": "Invalid app Token"})
        handler = {
            "/payment/create": self._create, "/payment/execute": self._execute, "/query/payment": self._query,
            "/refund/payment/transaction": self._refund, "/refund/payment/status": self._refund_status,
        }[path]
        return handler(body)

    def _token(self, request, path, body) -> httpx.Response:
        if (request.headers.get("username"), request.headers.get("password"),
                body.get("app_key"), body.get("app_secret")) != (CREDS[0], CREDS[1], CREDS[2], CREDS[3]) or self.grant_fails:
            return httpx.Response(200, json={"statusCode": "9999", "statusMessage": "Invalid or unrecognized access credentials."})
        if path == "/auth/refresh-token" and not str(body.get("refresh_token", "")).startswith("refresh-"):
            return httpx.Response(200, json={"statusCode": "9999", "statusMessage": "System error"})
        token = f"id-token-{next(self._tokens)}"
        self.valid_tokens.add(token)
        return httpx.Response(200, json={"statusCode": "0000", "statusMessage": "Successful", "id_token": token,
                                         "token_type": "Bearer", "expires_in": "3600",
                                         "refresh_token": f"refresh-{token}"})

    def _authorised(self, request) -> bool:
        if request.headers.get("x-app-key") != CREDS[2]:
            return False
        header = request.headers.get("authorization", "")
        raw_ok = header in self.valid_tokens
        bearer_ok = header.startswith("Bearer ") and header[7:] in self.valid_tokens
        return {"raw": raw_ok, "bearer": bearer_ok, "any": raw_ok or bearer_ok}[self.accept]

    # -- payments --------------------------------------------------------------------------
    def _create(self, body) -> httpx.Response:
        if body.get("currency") != "BDT":
            return httpx.Response(200, json={"externalCode": "2007", "errorMessageEn": "Invalid currency"})
        pid = f"TR0011{next(self._ids):012d}"
        self.sessions[pid] = {"amount": body["amount"], "invoice": body["merchantInvoiceNumber"],
                              "callback": body["callbackURL"], "payer_reference": body["payerReference"],
                              "wallet": None, "state": "Initiated", "trx": None, "executions": 0}
        return httpx.Response(200, json={
            "paymentId": pid, "transactionStatus": "Initiated", "amount": body["amount"], "currency": "BDT",
            "intent": "sale", "merchantInvoiceNumber": body["merchantInvoiceNumber"],
            "bkashURL": f"https://sandbox.payment.bkash.test/?paymentId={pid}&hash=x&mode=0011&apiVersion=v2/",
            "paymentCreateTime": "2026-12-17T16:00:00:000 GMT+0600",
        })

    def _completed(self, pid: str) -> dict:
        s = self.sessions[pid]
        return {"paymentId": pid, "trxId": s["trx"], "transactionStatus": "Completed", "amount": s["amount"],
                "currency": "BDT", "intent": "sale", "merchantInvoiceNumber": s["invoice"],
                "payerAccount": s["wallet"], "paymentExecuteTime": "2026-12-17T16:01:00:000 GMT+0600"}

    def _execute(self, body) -> httpx.Response:
        pid = body.get("paymentId")
        s = self.sessions.get(pid)
        if s is None:
            return httpx.Response(200, json={"externalCode": "2002", "errorMessageEn": "Invalid Payment ID"})
        s["executions"] += 1
        if s["executions"] > 1:
            return httpx.Response(200, json={"externalCode": "2117",
                                             "errorMessageEn": "The payment execution has already been completed"})
        if s["wallet"] is None:  # the buyer never confirmed on bKash's page
            return httpx.Response(200, json={"externalCode": "2056", "errorMessageEn": "Invalid Payment State"})
        if s["wallet"] == WALLET_INSUFFICIENT:
            return httpx.Response(200, json={"externalCode": "2023", "errorMessageEn": "Insufficient Balance"})
        if s["wallet"] == WALLET_DEBIT_BLOCK:
            return httpx.Response(400, json={"externalCode": "2037", "errorMessageEn":
                                             "The account of the debit party is in a state which prohibits execution of this transaction"})
        if self.execute_still_running:
            raise httpx.ReadTimeout("bKash is still processing the execute")
        s["state"], s["trx"] = "Completed", f"TRX{pid[-8:]}"
        if self.execute_times_out:
            raise httpx.ReadTimeout("the answer was lost")
        return httpx.Response(200, json=self._completed(pid))

    def _query(self, body) -> httpx.Response:
        pid = body.get("paymentId")
        s = self.sessions.get(pid)
        if s is None:
            return httpx.Response(200, json={"externalCode": "2002", "errorMessageEn": "Invalid Payment ID"})
        if s["state"] == "Completed":
            answer = self._completed(pid)
            answer["merchantInvoice"] = answer.pop("merchantInvoiceNumber")  # the query's own name
            return httpx.Response(200, json={**answer, "verificationStatus": "Complete"})
        return httpx.Response(200, json={"paymentId": pid, "transactionStatus": "Initiated", "amount": s["amount"],
                                         "currency": "BDT", "merchantInvoice": s["invoice"],
                                         "verificationStatus": "Incomplete"})

    def _refund(self, body) -> httpx.Response:
        s = self.sessions.get(body.get("paymentId"))
        if s is None or s["trx"] != body.get("trxId"):
            return httpx.Response(200, json={"externalCode": "2077", "errorMessageEn": "Invalid TrxID"})
        done = sum((Decimal(r["amount"]) for r in self.refunds if r["paymentId"] == body["paymentId"]), Decimal("0"))
        if done + Decimal(body["refundAmount"]) > Decimal(s["amount"]):
            return httpx.Response(200, json={"externalCode": "2072", "errorMessageEn": "Refund amount not valid"})
        refund = {"paymentId": body["paymentId"], "amount": body["refundAmount"], "sku": body.get("sku"),
                  "reason": body.get("reason"), "refundTrxId": f"RF{len(self.refunds) + 1:08d}"}
        self.refunds.append(refund)
        return httpx.Response(200, json={"originalTrxId": s["trx"], "refundTrxId": refund["refundTrxId"],
                                         "refundTransactionStatus": "Completed", "refundAmount": body["refundAmount"],
                                         "currency": "BDT", "completedTime": "2026-12-17T16:05:00:000 GMT+0600"})

    def _refund_status(self, body) -> httpx.Response:
        mine = [r for r in self.refunds if r["paymentId"] == body.get("paymentId")]
        if not mine:
            return httpx.Response(200, json={"externalCode": "2127", "errorMessageEn": "Transaction not yet completed"})
        return httpx.Response(200, json={"originalTrxId": body.get("trxId"), "refundTransactions": [
            {"refundTrxId": r["refundTrxId"], "refundTransactionStatus": "Completed", "refundAmount": r["amount"]}
            for r in mine]})

    # -- helpers for assertions --------------------------------------------------------------
    def count(self, path: str) -> int:
        return sum(1 for p, _ in self.requests if p == path)
