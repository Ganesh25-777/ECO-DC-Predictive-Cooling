"""Service-layer tests: the engine must drive the unchanged V10 modules."""
import pytest

from backend.engine import EcoDcEngine, EngineError, expected_tier
from config import settings as S
from src.predictor import XGBoostPredictor
from src.prediction_schedule import latest_window

from backend_helpers import (attach_fake_device, make_csv, make_engine, prepared_engine,
                             set_telemetry)


def run(engine: EcoDcEngine, seconds: int) -> None:
    engine.start()
    for _ in range(seconds):
        engine.step()


def test_all_nine_models_load_unchanged():
    engine = make_engine()
    engine.ensure_predictor()
    status = engine.models_status()
    assert status["loaded"] is True
    assert [w["window_s"] for w in status["windows"]] == [10, 30, 60, 120, 180, 240, 300, 360, 600]
    assert all(w["loaded"] and w["file_present"] for w in status["windows"])
    assert len(status["feature_order"]) == 7


def test_seven_feature_mapping_is_automatic():
    engine = make_engine()
    workload = engine.upload(make_csv(), "job.csv")
    assert all(workload["mapping"][key] for key in S.FEATURE_KEYS)
    assert engine.validate()["ok"] is True


def test_missing_gpu_memory_temperature_blocks_preparation():
    engine = make_engine()
    workload = engine.upload(make_csv(drop="temp_mem_c"), "job.csv")
    assert workload["mapping"]["temp_mem_c"] is None
    report = engine.validate()
    assert report["ok"] is False
    assert any("GPU memory temperature" in p for p in report["problems"])
    with pytest.raises(EngineError) as err:
        engine.prepare()
    assert err.value.status == 422
    assert "GPU memory temperature" in err.value.message
    assert engine.job is None
    with pytest.raises(EngineError):
        engine.start()


def test_mapping_rejects_unknown_columns_and_features():
    engine = make_engine()
    engine.upload(make_csv(), "job.csv")
    with pytest.raises(EngineError):
        engine.set_mapping({"temp_mem_c": "cpu_temperature"})
    with pytest.raises(EngineError):
        engine.set_mapping({"cpu_temp": "timestamp"})


def test_one_second_replay_advances_one_row_per_step():
    engine = prepared_engine(70)
    assert engine.replay_status()["total_rows"] == 70
    run(engine, 5)
    assert engine.row_index == 5
    assert [r["elapsed_s"] for r in engine.replay_history] == [1, 2, 3, 4, 5]
    engine.pause()
    assert engine.running is False
    engine.reset()
    assert engine.row_index == 0 and len(engine.replay_history) == 0


def test_exclusive_staged_schedule_and_real_predictor():
    engine = prepared_engine(70)
    run(engine, 70)
    predictions = list(engine.prediction_history)
    assert [(p["elapsed_s"], p["model_window_s"]) for p in predictions] == [
        (10, 10), (20, 10), (30, 30), (40, 30), (50, 30), (60, 60), (70, 60)]
    # The engine's value must be exactly what the existing predictor returns.
    reference = XGBoostPredictor()
    rows = [{k: r[k] for k in S.FEATURE_KEYS} for r in engine.job.rows]
    for p in predictions:
        window = latest_window(rows[:p["elapsed_s"]], p["model_window_s"])
        expected, _ = reference.predict(window, p["model_window_s"])
        assert p["predicted_peak_gpu_c"] == pytest.approx(expected)
        assert p["input_rows"] == p["model_window_s"]
    assert engine.replay_status()["done"] is True
    assert engine.running is False


def test_takeover_clears_shorter_models_forecast():
    engine = prepared_engine(70)
    run(engine, 29)
    assert engine.latest_prediction is not None
    assert engine.active_model_window == 10
    # At 30 s the 30 s model takes over and immediately predicts.
    engine.step()
    assert engine.active_model_window == 30
    assert engine.prediction_history[-1]["model_window_s"] == 30


def test_offline_replay_sends_no_hardware_commands():
    engine = prepared_engine(30)
    run(engine, 30)
    assert all(row["command_sent"] is False for row in engine.replay_history)
    assert engine.device_status()["phase"] == "offline"
    assert engine.device_status()["telemetry"] is None


def test_arm_requires_every_safety_condition():
    engine = prepared_engine(70)
    with pytest.raises(EngineError):            # not connected
        engine.arm(True)
    attach_fake_device(engine)
    with pytest.raises(EngineError) as err:     # connected, no telemetry
        engine.arm(True)
    assert "telemetry" in err.value.message.lower()
    set_telemetry(engine)
    with pytest.raises(EngineError) as err:     # replay not running
        engine.arm(True)
    assert "not running" in err.value.message
    engine.start()
    with pytest.raises(EngineError) as err:     # checklist not confirmed
        engine.arm(False)
    assert "checklist" in err.value.message
    set_telemetry(engine, sensor_temp_c=45.0)
    with pytest.raises(EngineError):            # at the 45 C rig cutoff
        engine.arm(True)
    set_telemetry(engine, requires_rearm=True, safety_state="REARM_REQUIRED")
    with pytest.raises(EngineError):
        engine.arm(True)
    set_telemetry(engine)
    assert engine.arm(True)["armed_requested"] is True


def test_armed_commands_respect_60_percent_heater_cap_and_prediction_gate():
    engine = prepared_engine(70)
    fake = attach_fake_device(engine)
    set_telemetry(engine)
    engine.start()
    engine.arm(True)
    for _ in range(70):
        set_telemetry(engine)  # keep telemetry fresh
        engine.step()
    commands = [p for p in fake.payloads if p.get("arm")]
    assert commands, "armed commands should have been written"
    assert max(p["heater_pwm_pct"] for p in fake.payloads) <= S.HEATER_MAX_PWM_PCT
    # Before the first prediction (t < 10 s) the heater request must be zero.
    early = [p for p in fake.payloads if p["elapsed_s"] < 9 and p.get("arm")]
    assert early and all(p["heater_pwm_pct"] == 0.0 for p in early)
    assert all(p["type"] == "command" for p in fake.payloads)
    # Replay end sends an explicit disarm.
    assert fake.payloads[-1]["arm"] is False
    assert engine.device_armed is False


def test_stale_telemetry_removes_heater_drive():
    engine = prepared_engine(70)
    fake = attach_fake_device(engine)
    set_telemetry(engine)
    engine.start()
    engine.arm(True)
    for _ in range(15):
        set_telemetry(engine)
        engine.step()
    set_telemetry(engine, age_s=S.SERIAL_STALE_S + 1)
    before = len(fake.payloads)
    engine.step()
    sent = fake.payloads[before:]
    assert sent and sent[-1]["heater_pwm_pct"] == 0.0
    assert engine.latest_row["telemetry_degraded"] is True
    status = engine.device_status()
    assert status["phase"] == "stale" and status["can_arm"] is False


def test_hardware_fault_drops_arm_and_sends_nothing():
    engine = prepared_engine(70)
    fake = attach_fake_device(engine)
    set_telemetry(engine)
    engine.start()
    engine.arm(True)
    engine.step()
    set_telemetry(engine, safety_state="FAN_TACH_FAILSAFE", requires_rearm=True)
    before = len(fake.payloads)
    engine.step()
    assert engine.device_armed is False
    assert len(fake.payloads) == before  # no command while the fault is latched
    assert engine.status()["system"]["key"] == "lockout"


def test_sensor_fault_blocks_commands():
    engine = prepared_engine(30)
    fake = attach_fake_device(engine)
    set_telemetry(engine, sensor_ok=False, safety_state="SENSOR_FAULT_FAILSAFE", requires_rearm=True)
    engine.start()
    engine.step()
    assert fake.payloads == []
    assert engine.device_status()["can_arm"] is False


def test_clear_recovered_fault_follows_safety_policy():
    engine = prepared_engine(30)
    fake = attach_fake_device(engine)
    set_telemetry(engine, safety_state="RIG_OVER_TEMP_LOCKOUT", requires_rearm=True, sensor_temp_c=46.0)
    with pytest.raises(EngineError):
        engine.clear_recovered_fault()
    assert fake.payloads == []
    # A plain disarm must not clear a latch either.
    assert engine.disarm()["disarm_command_sent"] is False
    assert fake.payloads == []
    set_telemetry(engine, safety_state="FAN_TACH_FAILSAFE", requires_rearm=True, sensor_temp_c=30.0)
    assert engine.device_status()["can_clear_fault"] is True
    engine.clear_recovered_fault()
    assert fake.payloads[-1]["arm"] is False and fake.payloads[-1]["heater_pwm_pct"] == 0.0
    set_telemetry(engine)  # no latch
    with pytest.raises(EngineError):
        engine.clear_recovered_fault()


def test_serial_write_failure_is_reported_not_hidden():
    engine = prepared_engine(30)
    fake = attach_fake_device(engine)
    set_telemetry(engine)
    engine.start()
    engine.arm(True)
    fake.fail = True
    engine.step()
    assert engine.device_armed is False
    assert engine.link.connected is False
    assert "could not be sent" in (engine.last_error or "")
    assert any(e["severity"] == "critical" for e in engine.events.query())


def test_link_loss_never_keeps_arm_request():
    engine = prepared_engine(30)
    attach_fake_device(engine)
    set_telemetry(engine)
    engine.start()
    engine.arm(True)
    engine.link.connected = False
    engine.poll_device()
    assert engine.device_armed is False


def test_tier_boundaries_match_prototype_configuration():
    assert expected_tier(34.9) == {"tier": "Low", "fan_pwm_pct": 30.0}
    assert expected_tier(35.0) == {"tier": "Medium", "fan_pwm_pct": 30.0}
    assert expected_tier(45.0) == {"tier": "High", "fan_pwm_pct": 47.8}
    assert expected_tier(70.99)["tier"] == "High"
    assert expected_tier(71.0) == {"tier": "Critical", "fan_pwm_pct": 100.0}
    assert expected_tier(None) is None


def test_history_is_bounded_and_delta_cursors_work():
    engine = prepared_engine(30)
    run(engine, 12)
    first = engine.live()
    assert len(first["delta"]["replay"]) == 12
    epoch = first["status"]["epoch"]
    cursor = first["delta"]["replay"][-1]["id"]
    engine.step()
    second = engine.live(epoch=epoch, replay_after=cursor)
    assert [r["elapsed_s"] for r in second["delta"]["replay"]] == [13]
    assert engine.replay_history.maxlen == 20000
    assert engine.events._events.maxlen == 2000
    engine.reset()
    assert engine.live()["status"]["epoch"] != epoch


def test_telemetry_samples_and_safety_events_are_recorded():
    engine = prepared_engine(30)
    attach_fake_device(engine)
    set_telemetry(engine)
    engine.poll_device()
    set_telemetry(engine, safety_state="HOST_TIMEOUT_FAILSAFE", requires_rearm=True)
    engine.poll_device()
    set_telemetry(engine)
    engine.poll_device()
    descriptions = " | ".join(e["description"] for e in engine.events.query())
    assert "HOST_TIMEOUT_FAILSAFE" in descriptions
    assert "Recovered from HOST_TIMEOUT_FAILSAFE" in descriptions
    assert len(engine.telemetry_history) == 1  # sampled at most once per second
    assert engine.telemetry_history[0]["sensor_temp_c"] == 27.5
