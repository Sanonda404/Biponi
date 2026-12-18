
from enum import Enum

# ======================================================================
# ENUMS (mirror the CHECK constraints in the SQL schema)
# ======================================================================

class UserRole(str, Enum):
    FARMER = "farmer"
    BUYER = "buyer"
    DRIVER = "driver"
    AGENT = "agent"
    ADMIN = "admin"

class Language(str, Enum):
    BN = "bn"
    EN = "en"

class UserAccessChannel(str, Enum):
    APP = "app"
    SMS = "sms"
    VOICE = "voice"
    MIXED = "mixed"

class UserStatus(str, Enum):
    ACTIVE = "active"
    SUSPENDED = "suspended"
    DELETED = "deleted"

class BuyerProfileBuyerType(str, Enum):
    RETAILER = "retailer"
    RESTAURANT = "restaurant"
    CHAIN = "chain"
    WHOLESALER = "wholesaler"
    OTHER = "other"

class DriverProfileVehicleType(str, Enum):
    PICKUP = "pickup"
    MINI_TRUCK = "mini_truck"
    TRUCK = "truck"
    VAN = "van"

class VerifiedBadgeBadgeType(str, Enum):
    IDENTITY = "identity"
    QUALITY = "quality"
    TOP_SELLER = "top_seller"
    RELIABLE_DRIVER = "reliable_driver"

class CropCategory(str, Enum):
    VEGETABLE = "vegetable"
    FRUIT = "fruit"
    GRAIN = "grain"
    PULSE = "pulse"
    SPICE = "spice"
    OTHER = "other"
    # migration 016: the fish, meat and egg product groups (src/core/products.py)
    FISH = "fish"
    MEAT = "meat"
    EGG = "egg"

class CropDefaultUnit(str, Enum):
    KG = "kg"
    MAUND = "maund"
    PIECE = "piece"

class InputItemCategory(str, Enum):
    SEED = "seed"
    FERTILIZER = "fertilizer"
    PESTICIDE = "pesticide"
    EQUIPMENT = "equipment"

class ListingGrade(str, Enum):
    GRADE_A = "A"
    GRADE_B = "B"
    GRADE_C = "C"
    UNGRADED = "ungraded"

class ListingCreatedVia(str, Enum):
    APP = "app"
    SMS = "sms"
    VOICE = "voice"

class ListingStatus(str, Enum):
    PENDING_REVIEW = "pending_review"
    ACTIVE = "active"
    REJECTED = "rejected"
    RESERVED = "reserved"
    SOLD = "sold"
    EXPIRED = "expired"
    CANCELLED = "cancelled"

class SellingUnit(str, Enum):
    """Unit a listing is sold in (migration 003). Quantities, offers and prices all use it."""
    KG = "kg"
    PIECE = "piece"
    MAUND = "maund"

class ListingMediaMediaType(str, Enum):
    PHOTO = "photo"
    VIDEO = "video"

class SampleRequestStatus(str, Enum):
    REQUESTED = "requested"
    APPROVED = "approved"
    SHIPPED = "shipped"
    DELIVERED = "delivered"
    REJECTED = "rejected"
    CANCELLED = "cancelled"  # migration 002: closed because the listing was cancelled

class NegotiationThreadThreadType(str, Enum):
    TRADE = "trade"
    TRANSPORT = "transport"

class NegotiationThreadStatus(str, Enum):
    OPEN = "open"
    AGREED = "agreed"
    CLOSED = "closed"
    EXPIRED = "expired"

class ThreadParticipantRoleInThread(str, Enum):
    FARMER = "farmer"
    BUYER = "buyer"
    DRIVER = "driver"

class OfferStatus(str, Enum):
    PENDING = "pending"
    COUNTERED = "countered"
    ACCEPTED = "accepted"
    REJECTED = "rejected"
    EXPIRED = "expired"
    WITHDRAWN = "withdrawn"  # migration 002: taken back by its author
    CANCELLED = "cancelled"  # migration 002: invalidated because the listing was cancelled

class ChatMessageMessageType(str, Enum):
    TEXT = "text"
    VOICE = "voice"
    OFFER_EVENT = "offer_event"
    SYSTEM = "system"

class GroupDealDealType(str, Enum):
    GROUP_SELLING = "group_selling"
    GROUP_BUYING = "group_buying"
    INPUT_BUYING = "input_buying"

class GroupDealStatus(str, Enum):
    FORMING = "forming"
    LOCKED = "locked"
    FULFILLED = "fulfilled"
    FAILED = "failed"
    CANCELLED = "cancelled"

class GroupDealMemberStatus(str, Enum):
    JOINED = "joined"
    CONFIRMED = "confirmed"
    WITHDRAWN = "withdrawn"

class OrderStatus(str, Enum):
    CONFIRMED = "confirmed"
    AWAITING_DRIVER = "awaiting_driver"
    IN_TRANSIT = "in_transit"
    DELIVERED = "delivered"
    COMPLETED = "completed"
    DISPUTED = "disputed"
    CANCELLED = "cancelled"

class TransportJobStatus(str, Enum):
    OPEN = "open"
    ASSIGNED = "assigned"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    CANCELLED = "cancelled"

# migration 004
class TransportOfferStatus(str, Enum):
    PENDING = "pending"
    COUNTERED = "countered"
    ACCEPTED = "accepted"
    REJECTED = "rejected"
    WITHDRAWN = "withdrawn"
    CANCELLED = "cancelled"

# migration 004: set by Biponi staff only
class DriverVerificationStatus(str, Enum):
    PENDING = "pending"
    VERIFIED = "verified"
    REJECTED = "rejected"
    SUSPENDED = "suspended"

class PaymentType(str, Enum):
    ESCROW_HOLD = "escrow_hold"
    PAYOUT = "payout"
    REFUND = "refund"

class PaymentMethod(str, Enum):
    BKASH = "bkash"
    NAGAD = "nagad"
    BANK = "bank"
    CASH = "cash"

class PaymentStatus(str, Enum):
    PENDING = "pending"
    HELD = "held"
    RELEASED = "released"
    FAILED = "failed"
    REFUNDED = "refunded"

class FeeLedgerFeeType(str, Enum):
    COMMISSION = "commission"
    TRANSPORT = "transport"
    GROUP_BUYING = "group_buying"

class DisputeReason(str, Enum):
    QUALITY = "quality"
    QUANTITY = "quantity"
    LATE = "late"
    NON_PAYMENT = "non_payment"
    DAMAGE = "damage"
    OTHER = "other"

class DisputeStatus(str, Enum):
    OPEN = "open"
    INVESTIGATING = "investigating"
    RESOLVED = "resolved"
    REJECTED = "rejected"

class BuyerSubscriptionStatus(str, Enum):
    ACTIVE = "active"
    EXPIRED = "expired"
    CANCELLED = "cancelled"

class MarketPriceSource(str, Enum):
    PLATFORM_TRADE = "platform_trade"
    LISTING_ASK = "listing_ask"
    WHOLESALE_MARKET = "wholesale_market"
    MIDDLEMAN_SURVEY = "middleman_survey"

class CropSupplyStatMetric(str, Enum):
    AVAILABILITY = "availability"
    CONFIRMED_TRADE = "confirmed_trade"

class CropAdvisorySeason(str, Enum):
    WINTER = "winter"
    SUMMER = "summer"
    MONSOON = "monsoon"

class CropAdvisoryDemandLevel(str, Enum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"

class VoiceSessionChannel(str, Enum):
    CALL_BOT = "call_bot"
    IVR = "ivr"
    APP_VOICE = "app_voice"
    HELPLINE = "helpline"

class VoiceSessionStatus(str, Enum):
    COMPLETED = "completed"
    DROPPED = "dropped"
    ESCALATED = "escalated"

class SmsMessageDirection(str, Enum):
    INBOUND = "inbound"
    OUTBOUND = "outbound"

class SmsMessageStatus(str, Enum):
    QUEUED = "queued"
    SENT = "sent"
    DELIVERED = "delivered"
    FAILED = "failed"
    RECEIVED = "received"

class NotificationType(str, Enum):
    NEW_OFFER = "new_offer"
    ORDER_UPDATE = "order_update"
    DELIVERY_PROGRESS = "delivery_progress"
    PRICE_ALERT = "price_alert"
    GROUP_DEAL = "group_deal"
    DISPUTE = "dispute"
    SYSTEM = "system"

class NotificationChannel(str, Enum):
    PUSH = "push"
    SMS = "sms"
    VOICE = "voice"
    IN_APP = "in_app"

class NotificationStatus(str, Enum):
    QUEUED = "queued"
    SENT = "sent"
    READ = "read"
    FAILED = "failed"

class DeviceTokenPlatform(str, Enum):
    ANDROID = "android"
    IOS = "ios"
    WEB = "web"

class PriceAlertCondition(str, Enum):
    ABOVE = "above"
    BELOW = "below"

class PriceAlertChannel(str, Enum):
    PUSH = "push"
    SMS = "sms"
    VOICE = "voice"