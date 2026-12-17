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
  refresh      POST {base}/auth/refresh-token     same headers, body app_key/app_secret/refresh_token
  create       POST {base}/payment/create         -> paymentId, bkashURL (valid 24 hours)
  execute      POST {base}/payment/execute        -> trxId, transactionStatus "Completed"
  query        POST {base}/query/payment          -> transactionStatus, merchantInvoice (the
                                                     query names the invoice merchantInvoice,
                                                     create and execute merchantInvoiceNumber)
  refund       POST {base}/refund/payment/transaction  -> refundTrxId, refundTransactionStatus
  refund state POST {base}/refund/payment/status  -> refundTransactions[] (one entry per refund)
Requests carry the id_token in the Authorization header exactly as bKash's own samples do (no
"Bearer " prefix; the reference tables say Bearer). If bKash refuses the token (HTTP 401/403 or
code 2079 "Invalid app Token"), the same call is retried once with the other form, and the form
that works is kept; only then is a new token requested.
"mode" is not a create field in v2 Tokenized Checkout and is never sent.
A token is valid for an hour and bKash blocks an app for an hour after more than two Grant or
Refresh calls in an hour, so: the token is cached (in memory, and optionally in
BKASH_TOKEN_CACHE_FILE for a reloading dev server), renewed with the refresh token about five
minutes before it expires, and this client itself never makes a third token request within an
hour (it reports bKash as unavailable instead of getting the app blocked).
Payouts (B2B disbursement) are a separate bKash product and are NOT implemented: withdrawals
are settled manually by an admin (src/services/wallet_services.py).
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import threading
import time
from collections import deque
from dataclasses import dataclass, field
from pathlib import Path
from decimal import Decimal, InvalidOperation
from typing import Any, Protocol

import httpx

from src.core.config import get_config

logger = logging.getLogger(__name__)

# bKash error codes meaning "this payment was already executed / completed": ask for its state
# instead of treating the answer as a failure.
ALREADY_EXECUTED = {"2062", "2068", "2117", "2119"}
# "Invalid app Token": the access token itself was refused.
TOKEN_REFUSED = {"2079"}
TOKEN_REQUESTS_PER_HOUR = 2  # bKash's own limit for Grant + Refresh together

# What a buyer is told when bKash declines (codes from developer.bka.sh payment error codes).
FAILURE_REASONS = {
    "2023": "Your bKash account does not have enough balance for this payment.",
    "2037": "bKash does not allow this account to make the payment right now (the account is blocked for payments).",
    "2038": "bKash does not allow this account to make the payment right now (the account is blocked for payments).",
    "2080": "bKash does not allow this account to make the payment right now (the account is blocked for payments).",
    "2081": "bKash does not allow this account to make the payment right now (the account is blocked for payments).",
    "2010": "bKash did not accept the verification code or PIN. No money was taken.",
    "2011": "bKash did not accept the verification code or PIN. No money was taken.",
    "2014": "bKash did not accept the verification code or PIN. No money was taken.",
    "2015": "bKash did not accept the verification code or PIN. No money was taken.",
    "2016": "bKash did not accept the verification code or PIN. No money was taken.",
    "2017": "bKash did not accept the verification code or PIN. No money was taken.",
    "2018": "The time to confirm the payment on bKash ran out. No money was taken.",
    "2019": "The time to confirm the payment on bKash ran out. No money was taken.",
    "2056": "This bKash checkout is no longer valid. No money was taken.",
}
DEFAULT_FAILURE_REASON = "bKash did not complete the payment."


def failure_reason(code: str | None) -> str:
    return FAILURE_REASONS.get(str(code or ""), DEFAULT_FAILURE_REASON)


class ProviderError(Exception):
    """The provider could not be reached or refused the request.

    kind: "timeout" | "unavailable" (state unknown: query before deciding anything),
          "rejected" (the provider answered with an error code), "config".
    """

    def __init__(self, kind: str, message: str, *, code: str | None = None, raw: dict | None = None,
                 http_status: int | None = None):
        super().__init__(message)
        self.kind = kind
        self.code = code
        self.http_status = http_status
        self.raw = sanitize(raw or {})

    @property
    def token_refused(self) -> bool:
        return self.kind == "rejected" and (self.http_status in (401, 403) or self.code in TOKEN_REFUSED)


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
    TOKEN_MARGIN_SECONDS = 300  # renew the token 5 minutes before it expires
    REFRESH_TOKEN_SECONDS = 29 * 24 * 3600  # bKash: a refresh token lasts 30 days
    READY_OK_SECONDS = 300
    READY_FAILED_SECONDS = 600  # a failed check is not repeated sooner (token requests are limited)

    def __init__(self, *, base_url: str, credentials: tuple[str, str, str, str], timeout: float,
                 transport: httpx.BaseTransport | None = None, auth_scheme: str = "raw",
                 token_cache_file: str | None = None, clock=time.time):
        self._base = base_url.rstrip("/")
        self._username, self._password, self._app_key, self._app_secret = credentials
        self._client = httpx.Client(timeout=timeout, transport=transport)
        self._lock = threading.Lock()
        self._clock = clock
        self._scheme = "bearer" if auth_scheme == "bearer" else "raw"
        self._token: str | None = None
        self._token_expires = 0.0  # wall-clock seconds
        self._refresh_token: str | None = None
        self._refresh_expires = 0.0
        self._token_requests: deque[float] = deque()
        self._ready: tuple[bool, str | None] = (False, None)
        self._ready_until = 0.0
        self._cache = Path(token_cache_file) if token_cache_file else None
        # Ties a cached token to these credentials and this bKash environment (never the secrets).
        self._fingerprint = hashlib.sha256(f"{self._base}|{self._username}|{self._app_key}".encode()).hexdigest()
        self._load_cache()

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
            raise ProviderError("unavailable", f"bKash answered HTTP {response.status_code}.",
                                http_status=response.status_code)
        try:
            data = response.json()
        except ValueError:
            raise ProviderError("unavailable", "bKash sent a response that is not JSON.",
                                http_status=response.status_code) from None
        if not isinstance(data, dict):
            raise ProviderError("unavailable", "bKash sent an unexpected response.", http_status=response.status_code)
        if response.status_code >= 400:
            raise ProviderError("rejected", f"bKash refused the request (HTTP {response.status_code}).",
                                code=_error_code(data), raw=data, http_status=response.status_code)
        return data

    # -- access token ------------------------------------------------------------
    def _load_cache(self) -> None:
        if self._cache is None or not self._cache.is_file():
            return
        try:
            data = json.loads(self._cache.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return
        if not isinstance(data, dict) or data.get("fingerprint") != self._fingerprint:
            return
        self._token = data.get("id_token") or None
        self._token_expires = float(data.get("expires_at") or 0)
        self._refresh_token = data.get("refresh_token") or None
        self._refresh_expires = float(data.get("refresh_expires_at") or 0)
        self._token_requests = deque(float(t) for t in data.get("requests", []) if isinstance(t, (int, float)))
        if data.get("scheme") in ("raw", "bearer"):
            self._scheme = data["scheme"]

    def _save_cache(self) -> None:
        if self._cache is None:
            return
        payload = json.dumps({
            "fingerprint": self._fingerprint, "id_token": self._token, "expires_at": self._token_expires,
            "refresh_token": self._refresh_token, "refresh_expires_at": self._refresh_expires,
            "requests": list(self._token_requests), "scheme": self._scheme,
        })
        try:
            self._cache.parent.mkdir(parents=True, exist_ok=True)
            temp = self._cache.with_suffix(self._cache.suffix + ".tmp")
            fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                handle.write(payload)
            os.replace(temp, self._cache)
        except OSError:
            logger.warning("The bKash token cache file could not be written; the token stays in memory only.")

    def _count_token_request(self) -> None:
        now = self._clock()
        while self._token_requests and self._token_requests[0] <= now - 3600:
            self._token_requests.popleft()
        if len(self._token_requests) >= TOKEN_REQUESTS_PER_HOUR:
            # A third request would get the app blocked by bKash for an hour.
            raise ProviderError("unavailable", "bKash access tokens were already requested twice this hour.")
        self._token_requests.append(now)

    def _request_token(self) -> None:
        """Renew with the refresh token when there is one, else grant a new token."""
        headers = {"username": self._username, "password": self._password,
                   "Content-Type": "application/json", "Accept": "application/json"}
        data = None
        if self._refresh_token and self._clock() < self._refresh_expires:
            self._count_token_request()
            try:
                data = self._post("/auth/refresh-token", {"app_key": self._app_key, "app_secret": self._app_secret,
                                                          "refresh_token": self._refresh_token}, headers)
                if not data.get("id_token"):
                    data = None
            except ProviderError as exc:
                if exc.kind != "rejected":
                    raise
                data = None
            if data is None:
                self._refresh_token = None
        if data is None:
            self._count_token_request()
            data = self._post("/auth/grant-token", {"app_key": self._app_key, "app_secret": self._app_secret}, headers)
        token = data.get("id_token")
        if not token:
            self._save_cache()  # keep the request count, so a restart does not ask again at once
            # Never include the response itself: it may echo credentials.
            raise ProviderError("rejected", "bKash did not grant an access token.", code=_error_code(data))
        try:
            lifetime = float(data.get("expires_in") or 3600)
        except (TypeError, ValueError):
            lifetime = 3600.0
        now = self._clock()
        self._token = str(token)
        self._token_expires = now + max(60.0, lifetime - self.TOKEN_MARGIN_SECONDS)
        if data.get("refresh_token"):
            self._refresh_token = str(data["refresh_token"])
            self._refresh_expires = now + self.REFRESH_TOKEN_SECONDS
        self._save_cache()
        logger.info("bKash access token obtained (valid for about %d minutes).", int(lifetime // 60))

    def _token_value(self) -> str:
        with self._lock:
            if not self._token or self._clock() >= self._token_expires:
                try:
                    self._request_token()
                except ProviderError:
                    self._save_cache()
                    raise
            return self._token

    def _drop_token(self, token: str) -> None:
        with self._lock:
            if self._token == token:
                self._token = None
                self._token_expires = 0.0
                self._save_cache()

    def ready(self) -> tuple[bool, str | None]:
        """Is bKash usable: does it grant this app an access token? Cached (a failure for ten
        minutes), so checkout pages never trigger more token requests than bKash allows."""
        now = self._clock()
        if now < self._ready_until:
            return self._ready
        try:
            self._token_value()
            result, hold = (True, None), self.READY_OK_SECONDS
        except ProviderError as exc:
            detail = f" (code {exc.code})" if exc.code else ""
            result, hold = (False, f"{exc}{detail}"), self.READY_FAILED_SECONDS
            logger.warning("bKash is not ready: %s", result[1])
        self._ready, self._ready_until = result, now + hold
        return result

    @property
    def last_ready_reason(self) -> str | None:
        """The reason from the last readiness check, without asking bKash."""
        return self._ready[1] if self._ready_until else None

    def _headers(self, token: str, scheme: str) -> dict:
        return {
            "Authorization": f"Bearer {token}" if scheme == "bearer" else token,
            "X-App-Key": self._app_key,
            "Content-Type": "application/json",
            "Accept": "application/json",
        }

    def _attempt(self, path: str, body: dict, token: str, scheme: str) -> dict:
        data = self._post(path, body, self._headers(token, scheme))
        code = _error_code(data)
        if code in TOKEN_REFUSED:
            raise ProviderError("rejected", "bKash refused the access token.", code=code, raw=data)
        return data

    def _call(self, path: str, body: dict) -> dict:
        """One API call. A refused token is never a payment answer (bKash did nothing with the
        request), so the call is safely repeated: first with the other Authorization form, then
        once with a new token."""
        token, scheme = self._token_value(), self._scheme
        try:
            return self._attempt(path, body, token, scheme)
        except ProviderError as exc:
            if not exc.token_refused:
                raise
        other = "bearer" if scheme == "raw" else "raw"
        try:
            data = self._attempt(path, body, token, other)
        except ProviderError as exc:
            if not exc.token_refused:
                raise
        else:
            with self._lock:
                self._scheme = other
                self._save_cache()
            logger.info("bKash accepted the %s Authorization form; using it from now on.", other)
            return data
        self._drop_token(token)
        return self._attempt(path, body, self._token_value(), self._scheme)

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
                                      timeout=config.BKASH_TIMEOUT_SECONDS, auth_scheme=config.BKASH_AUTH_SCHEME,
                                      token_cache_file=config.BKASH_TOKEN_CACHE_FILE)
        return _provider


def bkash_status_reason() -> str | None:
    """For the admin pages: why bKash is off, without calling bKash (the configuration, or the
    last failed readiness check). Never contains a credential."""
    reason = get_config().bkash_unavailable_reason
    if reason is None and _provider is not None:
        reason = _provider.last_ready_reason
    return reason
