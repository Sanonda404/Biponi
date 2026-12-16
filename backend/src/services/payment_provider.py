"""Payment providers behind one small interface (migration 009).

The payment services never talk to bKash directly: they call a PaymentProvider. Production
code gets BkashProvider (bKash Tokenized Checkout v2) when the backend environment holds the
merchant credentials (src/core/config.py); automated tests inject a fake through the
`get_payment_provider` FastAPI dependency. No test ever reaches bKash.

What this module guarantees:
  * merchant credentials and access tokens stay in this process: they are never returned,
    logged, or stored in the database;
  * every provider response is reduced by `sanitize()` to an allow-list of fields before it
    is stored in payment_events (the payer's wallet number is masked);
  * a timeout or network failure is reported as ProviderError(kind="timeout"/"unavailable"),
    never as a failed payment: the caller then asks bKash for the payment's real state
    (Query Payment) instead of guessing.

bKash facts used here (developer.bka.sh, Tokenized Checkout):
  grant token  POST {base}/auth/grant-token       headers username/password, body app_key/app_secret
  create       POST {base}/payment/create         -> paymentId, bkashURL (valid 24 hours)
  execute      POST {base}/payment/execute        -> trxId, transactionStatus "Completed"
  query        POST {base}/query/payment          -> transactionStatus, merchantInvoice (the
                                                     query names the invoice merchantInvoice,
                                                     create and execute merchantInvoiceNumber)
  refund       POST {base}/refund/payment/transaction  -> refundTrxId, refundTransactionStatus
  refund state POST {base}/refund/payment/status  -> refundTransactions[] (one entry per refund)
Requests carry the id_token in the Authorization header exactly as bKash's own samples do (no
"Bearer " prefix; the reference table says Bearer, so check this first if sandbox answers 401).
"mode" is not a create field in v2 Tokenized Checkout and is never sent.
A token is valid for an hour and bKash blocks apps that ask for more than two per hour, so
the token is cached in memory and only requested again shortly before it expires.
Payouts (B2B disbursement) are a separate bKash product and are NOT implemented: withdrawals
are settled manually by an admin (src/services/wallet_services.py).
"""

from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
from typing import Any, Protocol

import httpx

from src.core.config import get_config

logger = logging.getLogger(__name__)

# bKash error codes meaning "this payment was already executed / completed": ask for its state
# instead of treating the answer as a failure.
ALREADY_EXECUTED = {"2062", "2068", "2117", "2119"}


class ProviderError(Exception):
    """The provider could not be reached or refused the request.

    kind: "timeout" | "unavailable" (state unknown: query before deciding anything),
          "rejected" (the provider answered with an error code), "config".
    """

    def __init__(self, kind: str, message: str, *, code: str | None = None, raw: dict | None = None):
        super().__init__(message)
        self.kind = kind
        self.code = code
        self.raw = sanitize(raw or {})


@dataclass(frozen=True)
class CheckoutSession:
    provider_payment_id: str
    redirect_url: str
    raw: dict = field(default_factory=dict)


@dataclass(frozen=True)
class ProviderPayment:
    """A payment's state as the provider reports it.

    status: "completed" (money captured), "pending" (initiated, not yet paid),
            "failed" (declined, cancelled or expired at the provider), "unknown".
    """

    status: str
    provider_payment_id: str | None = None
    trx_id: str | None = None
    amount: Decimal | None = None
    currency: str | None = None
    invoice: str | None = None
    payer_account: str | None = None
    error_code: str | None = None
    raw: dict = field(default_factory=dict)


@dataclass(frozen=True)
class ProviderRefund:
    status: str  # "completed" | "pending" | "failed"
    refund_trx_id: str | None = None
    error_code: str | None = None
    raw: dict = field(default_factory=dict)


class PaymentProvider(Protocol):
    name: str

    def create_payment(self, *, amount: Decimal, invoice: str, payer_reference: str,
                       callback_url: str) -> CheckoutSession: ...

    def execute_payment(self, provider_payment_id: str) -> ProviderPayment: ...

    def query_payment(self, provider_payment_id: str) -> ProviderPayment: ...

    def refund(self, *, provider_payment_id: str, trx_id: str, amount: Decimal, reason: str,
               sku: str) -> ProviderRefund: ...

    def refund_status(self, *, provider_payment_id: str, trx_id: str) -> ProviderRefund: ...


# ---------------------------------------------------------------------------
# sanitising provider responses before they are stored
# ---------------------------------------------------------------------------
_SAFE_FIELDS = {
    "paymentID", "paymentId", "trxID", "trxId", "transactionStatus", "verificationStatus",
    "amount", "currency", "intent", "merchantInvoiceNumber", "merchantInvoice", "paymentCreateTime",
    "paymentExecuteTime", "statusCode", "statusMessage", "externalCode", "errorCode",
    "errorMessage", "errorMessageEn", "refundTrxId", "refundTrxID", "refundTransactionStatus",
    "refundAmount", "completedTime", "originalTrxId", "originalTrxID", "internalCode",
    "errorMessageBn", "refundCount",
}


def mask_account(number: Any) -> str | None:
    """'01712345678' -> '017*****678'. Anything shorter than 6 characters is fully masked."""
    if not number:
        return None
    text = str(number)
    return text[:3] + "*" * (len(text) - 6) + text[-3:] if len(text) >= 6 else "*" * len(text)


def sanitize(raw: Any) -> dict:
    """Keep only allow-listed, non-secret fields (strings capped at 200 characters)."""
    if not isinstance(raw, dict):
        return {}
    clean: dict[str, Any] = {}
    for key, value in raw.items():
        if key in _SAFE_FIELDS and (value is None or isinstance(value, (str, int, float, bool))):
            clean[key] = value[:200] if isinstance(value, str) else value
    if "payerAccount" in raw or "customerMsisdn" in raw:
        clean["payerAccount"] = mask_account(raw.get("payerAccount") or raw.get("customerMsisdn"))
    return clean


def _decimal(value: Any) -> Decimal | None:
    try:
        return Decimal(str(value)).quantize(Decimal("0.01")) if value not in (None, "") else None
    except (InvalidOperation, ValueError):
        return None


def _first(raw: dict, *keys: str) -> Any:
    for key in keys:
        if raw.get(key) not in (None, ""):
            return raw[key]
    return None


def _error_code(raw: dict) -> str | None:
    code = _first(raw, "externalCode", "errorCode")
    status_code = raw.get("statusCode")
    if code is None and status_code not in (None, "", "0000"):
        code = status_code
    return str(code) if code is not None else None


def parse_payment(raw: dict) -> ProviderPayment:
    """Turn an execute / query response into a ProviderPayment."""
    state = str(raw.get("transactionStatus") or "").strip().lower()
    code = _error_code(raw)
    if state == "completed" and code is None:
        status = "completed"
    elif state in {"initiated", "pending", "authorized"}:
        status = "pending"
    elif state in {"failed", "cancelled", "canceled", "expired", "declined"}:
        status = "failed"
    elif code is not None:
        status = "failed"
    else:
        status = "unknown"
    return ProviderPayment(
        status=status,
        provider_payment_id=_first(raw, "paymentID", "paymentId"),
        trx_id=_first(raw, "trxID", "trxId"),
        amount=_decimal(raw.get("amount")),
        currency=raw.get("currency"),
        invoice=_first(raw, "merchantInvoiceNumber", "merchantInvoice"),
        payer_account=mask_account(_first(raw, "payerAccount", "customerMsisdn")),
        error_code=code,
        raw=sanitize(raw),
    )


def parse_refund(raw: dict) -> ProviderRefund:
    """A refund answer, or a refund-status answer. The status call lists every refund of the
    payment in refundTransactions[]; the newest one (the last) is the one reported, and its
    fields are lifted to the top so sanitize() keeps them."""
    entries = raw.get("refundTransactions")
    if isinstance(entries, list) and entries and isinstance(entries[-1], dict) and _error_code(raw) is None:
        raw = {**{k: v for k, v in raw.items() if k != "refundTransactions"}, **entries[-1],
               "refundCount": len(entries)}
    state = str(_first(raw, "refundTransactionStatus", "transactionStatus") or "").strip().lower()
    code = _error_code(raw)
    if state == "completed" and code is None:
        status = "completed"
    elif state in {"initiated", "pending", "processing"} and code is None:
        status = "pending"
    else:
        status = "failed"
    return ProviderRefund(status=status, refund_trx_id=_first(raw, "refundTrxId", "refundTrxID"),
                          error_code=code, raw=sanitize(raw))


# ---------------------------------------------------------------------------
# bKash Tokenized Checkout
# ---------------------------------------------------------------------------
class BkashProvider:
    name = "bkash"
    TOKEN_MARGIN_SECONDS = 300  # ask for a new token 5 minutes before the old one expires

    def __init__(self, *, base_url: str, credentials: tuple[str, str, str, str], timeout: float,
                 transport: httpx.BaseTransport | None = None):
        self._base = base_url.rstrip("/")
        self._username, self._password, self._app_key, self._app_secret = credentials
        self._client = httpx.Client(timeout=timeout, transport=transport)
        self._lock = threading.Lock()
        self._token: str | None = None
        self._token_expires = 0.0

    def __repr__(self) -> str:  # never print credentials or the token
        return "BkashProvider()"

    # -- transport ------------------------------------------------------------
    def _post(self, path: str, body: dict, headers: dict) -> dict:
        try:
            response = self._client.post(self._base + path, json=body, headers=headers)
        except httpx.TimeoutException:
            raise ProviderError("timeout", "bKash did not answer in time.") from None
        except httpx.HTTPError:
            raise ProviderError("unavailable", "bKash could not be reached.") from None
        if response.status_code >= 500:
            raise ProviderError("unavailable", f"bKash answered HTTP {response.status_code}.")
        try:
            data = response.json()
        except ValueError:
            raise ProviderError("unavailable", "bKash sent a response that is not JSON.") from None
        if not isinstance(data, dict):
            raise ProviderError("unavailable", "bKash sent an unexpected response.")
        if response.status_code >= 400:
            raise ProviderError("rejected", f"bKash refused the request (HTTP {response.status_code}).",
                                code=_error_code(data), raw=data)
        return data

    def _token_value(self) -> str:
        with self._lock:
            if self._token and time.monotonic() < self._token_expires:
                return self._token
            data = self._post(
                "/auth/grant-token",
                {"app_key": self._app_key, "app_secret": self._app_secret},
                {"username": self._username, "password": self._password,
                 "Content-Type": "application/json", "Accept": "application/json"},
            )
            token = data.get("id_token")
            if not token:
                # Never include the response itself: it may echo credentials.
                raise ProviderError("rejected", "bKash did not grant an access token.", code=_error_code(data))
            try:
                lifetime = float(data.get("expires_in") or 3600)
            except (TypeError, ValueError):
                lifetime = 3600.0
            self._token = str(token)
            self._token_expires = time.monotonic() + max(60.0, lifetime - self.TOKEN_MARGIN_SECONDS)
            logger.info("bKash access token granted (valid for about %d minutes).", int(lifetime // 60))
            return self._token

    def _call(self, path: str, body: dict) -> dict:
        headers = {
            "Authorization": self._token_value(),
            "X-App-Key": self._app_key,
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        return self._post(path, body, headers)

    # -- operations ------------------------------------------------------------
    def create_payment(self, *, amount: Decimal, invoice: str, payer_reference: str,
                       callback_url: str) -> CheckoutSession:
        data = self._call("/payment/create", {
            "payerReference": payer_reference,
            "callbackURL": callback_url,
            "amount": f"{amount:.2f}",
            "currency": "BDT",
            "intent": "sale",
            "merchantInvoiceNumber": invoice,
        })
        payment_id = _first(data, "paymentID", "paymentId")
        url = _first(data, "bkashURL", "bKashURL")
        if not payment_id or not url or _error_code(data):
            raise ProviderError("rejected", "bKash did not create the payment.", code=_error_code(data), raw=data)
        if not str(url).startswith("https://"):
            raise ProviderError("rejected", "bKash returned an unexpected checkout address.", raw=data)
        return CheckoutSession(provider_payment_id=str(payment_id), redirect_url=str(url), raw=sanitize(data))

    def execute_payment(self, provider_payment_id: str) -> ProviderPayment:
        return parse_payment(self._call("/payment/execute", {"paymentId": provider_payment_id}))

    def query_payment(self, provider_payment_id: str) -> ProviderPayment:
        return parse_payment(self._call("/query/payment", {"paymentId": provider_payment_id}))

    def refund(self, *, provider_payment_id: str, trx_id: str, amount: Decimal, reason: str,
               sku: str) -> ProviderRefund:
        return parse_refund(self._call("/refund/payment/transaction", {
            "paymentId": provider_payment_id,
            "trxId": trx_id,
            "refundAmount": f"{amount:.2f}",
            "sku": sku[:255],
            "reason": reason[:255],
        }))

    def refund_status(self, *, provider_payment_id: str, trx_id: str) -> ProviderRefund:
        return parse_refund(self._call("/refund/payment/status", {"paymentId": provider_payment_id, "trxId": trx_id}))


_provider: BkashProvider | None = None
_provider_lock = threading.Lock()


def get_payment_provider() -> PaymentProvider | None:
    """FastAPI dependency: the configured bKash provider, or None when bKash is not set up.
    Tests override this dependency with a fake; nothing here reads a database."""
    global _provider
    config = get_config()
    if not config.bkash_configured:
        return None
    with _provider_lock:
        if _provider is None:
            _provider = BkashProvider(base_url=config.BKASH_BASE_URL, credentials=config.bkash_credentials,
                                      timeout=config.BKASH_TIMEOUT_SECONDS)
        return _provider
