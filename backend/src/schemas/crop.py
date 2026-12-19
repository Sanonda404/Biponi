from pydantic import BaseModel, Field, ConfigDict
from src.schemas.enums import(
    CropCategory,
    CropDefaultUnit,
    InputItemCategory,
)

class CropCreate(BaseModel):
    """Payload to insert into `crops`."""
    name_en: str = Field(max_length=80)
    name_bn: str = Field(max_length=80)
    category: CropCategory | None = None
    default_unit: CropDefaultUnit | None = None
    season_start_month: int | None = Field(None, ge=1, le=12)
    season_end_month: int | None = Field(None, ge=1, le=12)
    perishability_days: int | None = None


class Crop(BaseModel):
    """Row of `crops` (PK: crop_id)."""
    crop_id: int
    name_en: str
    name_bn: str
    category: CropCategory | None = None
    default_unit: CropDefaultUnit | None = None
    season_start_month: int | None = None
    season_end_month: int | None = None
    perishability_days: int | None = None
    model_config = ConfigDict(from_attributes=True)

class InputItemCreate(BaseModel):
    """Payload to insert into `input_items`."""
    name_en: str = Field(max_length=100)
    name_bn: str | None = Field(None, max_length=100)
    category: InputItemCategory | None = None
    unit: str | None = Field(None, max_length=20)


class InputItem(BaseModel):
    """Row of `input_items` (PK: input_id)."""
    input_id: int
    name_en: str
    name_bn: str | None = None
    category: InputItemCategory | None = None
    unit: str | None = None
