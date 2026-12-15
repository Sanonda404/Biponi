"""The caller's own home location: district -> upazila -> union (Milestone 4, task D).

Only the authenticated user's own row is changed; the user is never taken from the body.
The three ids must form one chain in the geography tables, so a union can never be stored
under a district or upazila it does not belong to. users.union_id and users.upazila_id
(migration 007) are stored together; the district follows from them.
"""

from __future__ import annotations

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from src.models.models import District, Upazila
from src.models.models import Union as UnionModel
from src.models.models import User as UserModel
from src.schemas.location import MyLocation, MyLocationIn
from src.services.listing_services import home_location
from src.services.trade_common import E_UNION, invalid, write_transaction

E_DISTRICT = "Choose a valid district."
E_UPAZILA = "Choose an upazila in the selected district."
E_UPAZILA_VALID = "Choose a valid upazila."
E_UNION_IN_UPAZILA = "Choose a union in the selected upazila."
E_UNION_IN_DISTRICT = "Choose a union in the selected district."


def check_location_chain(db: Session, union_id: int, *, upazila_id: int | None = None,
                         district_id: int | None = None) -> None:
    """The union must exist, and the upazila / district sent with it must be its own.

    Used for the caller's home location (all three required) and for listings (union alone,
    or with the upazila and district chosen in the form). Raises 422 with the first problem.
    """
    if district_id is not None and db.execute(
        select(District.district_id).where(District.district_id == district_id)
    ).first() is None:
        raise invalid(E_DISTRICT)
    if upazila_id is not None:
        stmt = select(Upazila.upazila_id).where(Upazila.upazila_id == upazila_id)
        if district_id is not None:
            stmt = stmt.where(Upazila.district_id == district_id)
        if db.execute(stmt).first() is None:
            raise invalid(E_UPAZILA if district_id is not None else E_UPAZILA_VALID)
    row = db.execute(
        select(UnionModel.upazila_id, Upazila.district_id)
        .join(Upazila, Upazila.upazila_id == UnionModel.upazila_id)
        .where(UnionModel.union_id == union_id)
    ).first()
    if row is None:
        raise invalid(E_UNION_IN_UPAZILA if upazila_id is not None else E_UNION)
    if upazila_id is not None and row.upazila_id != upazila_id:
        raise invalid(E_UNION_IN_UPAZILA)
    if district_id is not None and row.district_id != district_id:
        raise invalid(E_UNION_IN_DISTRICT)


def get_my_location(db: Session, me: UserModel) -> MyLocation:
    return MyLocation(location=home_location(db, me.union_id))


def set_my_location(db: Session, me: UserModel, body: MyLocationIn) -> MyLocation:
    with write_transaction(db):
        check_location_chain(db, body.union_id, upazila_id=body.upazila_id, district_id=body.district_id)
        db.execute(
            update(UserModel).where(UserModel.user_id == me.user_id).values(union_id=body.union_id, upazila_id=body.upazila_id)
            .execution_options(synchronize_session=False)
        )
    return MyLocation(location=home_location(db, body.union_id))
