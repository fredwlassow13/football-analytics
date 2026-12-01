"""Validation rules shared by provider details and normalized event models."""

from pydantic import BaseModel


def reject_explicit_nulls(model: BaseModel) -> None:
    """Allow omitted fields while rejecting fields explicitly supplied as null."""
    for name in model.model_fields_set:
        if getattr(model, name) is None:
            raise ValueError(f"Explicit null {name} requires review")


def validate_related_event_ids(value: tuple[str, ...] | None) -> tuple[str, ...] | None:
    """Preserve missing, empty and repeated links; reject an empty target ID."""
    if value is not None and any(not event_id for event_id in value):
        raise ValueError("Related event IDs must be nonempty")
    return value
