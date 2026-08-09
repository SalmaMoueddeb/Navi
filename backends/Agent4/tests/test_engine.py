import pytest
from datetime import datetime, timedelta
from models import ProfileField, CurrentProfile, SyncEvent, SourceType, UserContext
from schemas import ValidationSchema
from engine import merge_profile

@pytest.fixture
def base_validation():
    return ValidationSchema(
        version="1.0",
        fields={
            "font_scale": {"allowed_types": ["float"], "high_stakes": False}
        }
    )

@pytest.fixture
def empty_profile():
    return CurrentProfile(
        user_context=UserContext(user_id="test_user", device_type="test", os_version="test")
    )

def test_explicit_choice_locks_field(empty_profile, base_validation):
    event = SyncEvent(
        field_name="font_scale",
        value=1.5,
        source=SourceType.EXPLICIT,
        timestamp=datetime.utcnow()
    )
    
    merge_profile(empty_profile, [event], base_validation)
    
    field = empty_profile.profile["font_scale"]
    assert field.value == 1.5
    assert field.confidence == 1.0
    assert field.locked is True

def test_passive_event_reinforcement(empty_profile, base_validation):
    now = datetime.utcnow()
    
    # First passive event initializes confidence to 0.1
    event1 = SyncEvent(
        field_name="font_scale",
        value=1.2,
        source=SourceType.PASSIVE,
        timestamp=now
    )
    merge_profile(empty_profile, [event1], base_validation)
    
    field = empty_profile.profile["font_scale"]
    assert field.confidence == 0.1
    
    # Second passive event reinforcing the same value
    event2 = SyncEvent(
        field_name="font_scale",
        value=1.2,
        source=SourceType.PASSIVE,
        timestamp=now + timedelta(hours=1)
    )
    merge_profile(empty_profile, [event2], base_validation)
    
    field = empty_profile.profile["font_scale"]
    assert field.confidence == 0.2  # 0.1 + 0.1

def test_feedback_undo_reduces_confidence_and_cooldowns(empty_profile, base_validation):
    now = datetime.utcnow()
    
    # Initialize with some confidence
    event1 = SyncEvent(field_name="font_scale", value=1.2, source=SourceType.PASSIVE, timestamp=now)
    merge_profile(empty_profile, [event1], base_validation)
    empty_profile.profile["font_scale"].confidence = 0.5
    
    # Undo event
    undo_event = SyncEvent(field_name="font_scale", value=1.0, source=SourceType.FEEDBACK_UNDO, timestamp=now + timedelta(hours=1))
    merge_profile(empty_profile, [undo_event], base_validation)
    
    field = empty_profile.profile["font_scale"]
    assert field.confidence == pytest.approx(0.1)  # 0.5 - 0.4
    assert field.cooldown_until is not None
    assert field.cooldown_until > now + timedelta(days=6)

def test_decay_logic(empty_profile, base_validation):
    now = datetime.utcnow()
    
    event1 = SyncEvent(field_name="font_scale", value=1.2, source=SourceType.PASSIVE, timestamp=now)
    merge_profile(empty_profile, [event1], base_validation)
    empty_profile.profile["font_scale"].confidence = 0.8
    
    # Simulate a passive event 10 days later (grace window < 10 <= stale window)
    event2 = SyncEvent(field_name="font_scale", value=1.2, source=SourceType.PASSIVE, timestamp=now + timedelta(days=10))
    merge_profile(empty_profile, [event2], base_validation)
    
    field = empty_profile.profile["font_scale"]
    # Decay of 0.1 applied -> 0.7. Then reinforcement of 0.1 * 0.25 = 0.025 -> 0.725
    assert field.confidence == pytest.approx(0.725)
    assert field.recovery_stage == 2 # moved from 1 to 2 because of the passive keep

def test_explicit_never_decays(empty_profile, base_validation):
    now = datetime.utcnow()
    
    event1 = SyncEvent(field_name="font_scale", value=1.5, source=SourceType.EXPLICIT, timestamp=now)
    merge_profile(empty_profile, [event1], base_validation)
    
    event2 = SyncEvent(field_name="font_scale", value=1.5, source=SourceType.PASSIVE, timestamp=now + timedelta(days=20))
    merge_profile(empty_profile, [event2], base_validation)
    
    field = empty_profile.profile["font_scale"]
    assert field.confidence == 1.0 # Should not have decayed
