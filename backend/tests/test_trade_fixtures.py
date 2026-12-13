"""The frontend's example trade data must have exactly the shape the API returns.

frontend/src/lib/trade-fixtures.ts is what the buyer and farmer screens and their tests
are built on. This test dumps it with Node and checks each object against the Pydantic
response model it stands for: it must validate, and it must have the same fields (no
missing and no extra keys, at every level). Skipped when Node or the frontend's
node_modules are not available.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path
from typing import Any, get_args, get_origin

import pytest
from pydantic import BaseModel

from src.schemas import location, trade

FRONTEND = Path(__file__).resolve().parents[2] / "frontend"
DUMP = FRONTEND / "tests" / "support" / "dump-trade-fixtures.mjs"

MODELS: dict[str, type[BaseModel]] = {
    "ThreadDetail": trade.ThreadDetail,
    "ThreadOut": trade.ThreadOut,
    "OrderOut": trade.OrderOut,
    "MessageOut": trade.MessageOut,
    "SampleOut": trade.SampleOut,
    "TradeSummary": trade.TradeSummary,
    "ListingActivity": trade.ListingActivity,
    "FarmerListing": trade.FarmerListing,
    "FarmerPhotoList": trade.FarmerPhotoList,
    "UploadPolicy": trade.UploadPolicy,
    "MyLocation": location.MyLocation,
}


@pytest.fixture(scope="module")
def fixtures() -> dict[str, list[dict[str, Any]]]:
    node = shutil.which("node")
    if node is None or not (FRONTEND / "node_modules" / "typescript").exists():
        pytest.skip("Node and the frontend's node_modules are needed to read the fixtures")
    result = subprocess.run(
        [node, str(DUMP)], cwd=FRONTEND, capture_output=True, text=True, encoding="utf-8", timeout=120
    )
    assert result.returncode == 0, result.stderr[-2000:]
    return json.loads(result.stdout)


def _model_in(annotation: Any) -> type[BaseModel] | None:
    """The Pydantic model inside `X`, `X | None` or `list[X]`, if any."""
    if isinstance(annotation, type) and issubclass(annotation, BaseModel):
        return annotation
    for arg in get_args(annotation):
        found = _model_in(arg)
        if found is not None:
            return found
    return None


def _same_fields(value: Any, model: type[BaseModel], path: str) -> list[str]:
    problems: list[str] = []
    if not isinstance(value, dict):
        return problems
    expected = set(model.model_fields)
    actual = set(value)
    for name in sorted(expected - actual):
        problems.append(f"{path}.{name} is missing")
    for name in sorted(actual - expected):
        problems.append(f"{path}.{name} is not in {model.__name__}")
    for name, field in model.model_fields.items():
        inner = _model_in(field.annotation)
        if inner is None or name not in value or value[name] is None:
            continue
        child = value[name]
        if get_origin(field.annotation) is list or isinstance(child, list):
            for i, item in enumerate(child):
                problems += _same_fields(item, inner, f"{path}.{name}[{i}]")
        else:
            problems += _same_fields(child, inner, f"{path}.{name}")
    return problems


def test_every_model_has_fixtures(fixtures):
    assert set(fixtures) == set(MODELS)
    assert all(fixtures[name] for name in MODELS)


@pytest.mark.parametrize("name", sorted(MODELS))
def test_fixtures_validate_and_have_exactly_the_model_fields(fixtures, name):
    model = MODELS[name]
    for i, item in enumerate(fixtures[name]):
        model.model_validate(item)  # raises on a wrong type or value
        assert _same_fields(item, model, f"{name}[{i}]") == []


def test_money_fixtures_use_the_api_two_place_strings(fixtures):
    """Decimals cross the API as strings with two places ("24.50"), never numbers."""
    for name, model in MODELS.items():
        for item in fixtures[name]:
            dumped = model.model_validate(item).model_dump(mode="json")
            _compare_money(item, dumped, name)


def _compare_money(fixture: Any, dumped: Any, path: str) -> None:
    if isinstance(dumped, dict):
        for key, value in dumped.items():
            _compare_money(fixture.get(key), value, f"{path}.{key}")
    elif isinstance(dumped, list):
        for i, value in enumerate(dumped):
            _compare_money(fixture[i], value, f"{path}[{i}]")
    elif isinstance(dumped, str) and path.rsplit(".", 1)[-1].endswith(("_kg", "_amount", "avg_rating")):
        assert fixture == dumped, f"{path}: fixture {fixture!r}, API sends {dumped!r}"
