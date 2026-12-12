"""HTTP and WebSocket tests for the local FastAPI backend."""
import pytest
from fastapi.testclient import TestClient

from backend import analytics
from backend.main import create_app

from backend_helpers import attach_fake_device, make_csv, make_engine, set_telemetry


@pytest.fixture()
def ctx(tmp_path):
    engine = make_engine()
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<!doctype html><title>ECO-DC</title>", encoding="utf-8")
    (dist / "assets" / "app.js").write_text("console.log('eco')", encoding="utf-8")
    client = TestClient(create_app(engine=engine, dist_dir=dist))
    return client, engine


def upload(client, seconds=40, drop=None, name="job.csv"):
    return client.post("/api/workload/upload", files={"file": (name, make_csv(seconds, drop), "text/csv")})


def test_health_and_status_shape(ctx):
    client, _ = ctx
    assert client.get("/api/health").json()["app"] == "eco-dc"
    status = client.get("/api/status").json()
    assert status["device"]["phase"] == "offline"
    assert status["device"]["telemetry"] is None          # no fabricated hardware values
    assert status["prediction"]["predicted_peak_gpu_c"] is None
    assert status["system"]["key"] == "waiting"
    assert [t["fan_pwm_pct"] for t in status["limits"]["tiers"]] == [30.0, 30.0, 47.8, 100.0]
    assert status["limits"]["heater_max_pwm_pct"] == 60.0
    assert status["limits"]["rig_software_cutoff_c"] == 45.0


def test_system_info_reads_firmware_constants(ctx):
    client, _ = ctx
    info = client.get("/api/system/info").json()
    fw = info["firmware"]
    assert (fw["ds18b20_pin"], fw["heater_mosfet_pin"], fw["fan_pwm_pin"], fw["fan_tach_pin"]) == (4, 18, 19, 34)
    assert fw["serial_baud"] == 115200 and info["firmware_protocol"] == 7
    assert fw["heater_max_pwm_pct"] == 60.0 and fw["rig_software_cutoff_c"] == 45.0
    assert info["streamlit_fallback"] is True


def test_upload_validate_prepare_replay_flow(ctx):
    client, engine = ctx
    res = upload(client, 40)
    assert res.status_code == 200
    body = res.json()
    assert body["uploaded"]["rows"] == 40 and body["uploaded"]["columns"] == 8
    assert len(body["uploaded"]["preview"]) == 25
    assert client.post("/api/workload/validate").json()["ok"] is True
    prepared = client.post("/api/workload/prepare", json={}).json()["prepared"]
    assert prepared["rows"] == 40 and prepared["available_stages"] == [10, 30]
    assert client.post("/api/replay/start").json()["running"] is True
    for _ in range(40):
        engine.step()
    history = client.get("/api/prediction/history").json()["predictions"]
    assert [p["model_window_s"] for p in history] == [10, 10, 30, 30]
    current = client.get("/api/prediction/current").json()
    assert current["active_window_s"] == 30 and current["input_rows"] == 30
    series = client.get("/api/analytics/series").json()
    assert len(series["replay"]) == 40
    assert client.get("/api/replay/status").json()["done"] is True
    assert client.post("/api/replay/start").status_code == 409
    assert client.post("/api/replay/reset").json()["row_index"] == 0


def test_invalid_and_incomplete_csv_get_clear_errors(ctx):
    client, _ = ctx
    bad = client.post("/api/workload/upload", files={"file": ("x.csv", b"", "text/csv")})
    assert bad.status_code == 422 and bad.json()["error"]["code"] == "empty_file"
    assert client.post("/api/workload/prepare", json={}).status_code == 409
    upload(client, 40, drop="temp_mem_c")
    res = client.post("/api/workload/prepare", json={})
    assert res.status_code == 422
    assert "GPU memory temperature" in res.json()["error"]["message"]
    assert client.post("/api/replay/start").status_code == 409


def test_manual_mapping_endpoint(ctx):
    client, _ = ctx
    upload(client, 40, drop="temp_mem_c")
    res = client.put("/api/workload/mapping", json={"mapping": {"temp_mem_c": "nope"}})
    assert res.status_code == 422
    res = client.put("/api/workload/mapping", json={"mapping": {"temp_mem_c": "temperature.gpu"}})
    assert res.status_code == 200 and res.json()["mapping"]["temp_mem_c"] == "temperature.gpu"
    assert client.get("/api/workload/mapping").json()["auto_mapping"]["temp_mem_c"] is None


def test_device_endpoints_validate_on_the_server(ctx):
    client, engine = ctx
    assert "ports" in client.get("/api/device/ports").json()
    assert client.post("/api/device/connect", json={"port": "COM_DOES_NOT_EXIST"}).status_code == 404
    assert client.post("/api/device/connect", json={}).status_code == 422
    res = client.post("/api/device/arm", json={"safety_confirmed": True})
    assert res.status_code == 409 and res.json()["error"]["code"] == "arm_refused"
    assert client.post("/api/device/clear-recovered-fault").status_code == 409
    assert client.post("/api/device/disarm").json()["disarm_command_sent"] is False

    upload(client, 40)
    client.post("/api/workload/prepare", json={})
    fake = attach_fake_device(engine)
    set_telemetry(engine)
    client.post("/api/replay/start")
    assert client.post("/api/device/arm", json={"safety_confirmed": False}).status_code == 409
    armed = client.post("/api/device/arm", json={"safety_confirmed": True})
    assert armed.status_code == 200 and armed.json()["armed_requested"] is True
    # The PC request is not the firmware state: telemetry still says disarmed.
    assert armed.json()["telemetry"]["armed"] is False
    out = client.post("/api/device/disarm").json()
    assert out["disarm_command_sent"] is True and out["armed_requested"] is False
    assert fake.payloads[-1]["arm"] is False
    assert out["ack_state"] == "pending"                  # sent is not the same as applied
    telemetry = client.get("/api/device/telemetry").json()
    assert telemetry["telemetry"]["sensor_temp_c"] == 27.5


def test_other_websites_cannot_send_commands(ctx):
    client, _ = ctx
    res = client.post("/api/device/disarm", headers={"Origin": "https://evil.example"})
    assert res.status_code == 403
    ok = client.post("/api/device/disarm", headers={"Origin": "http://localhost:5173"})
    assert ok.status_code == 200


def test_logs_filter_and_csv_export(ctx):
    client, _ = ctx
    upload(client, 40, drop="temp_mem_c")
    client.post("/api/workload/validate")
    warnings = client.get("/api/logs", params={"severity": "warning"}).json()["events"]
    assert warnings and all(e["severity"] == "warning" for e in warnings)
    dataset = client.get("/api/logs", params={"category": "dataset"}).json()["events"]
    assert all(e["category"] == "dataset" for e in dataset)
    assert client.get("/api/logs", params={"severity": "loud"}).status_code == 422
    export = client.get("/api/logs/export")
    assert export.headers["content-type"].startswith("text/csv")
    lines = export.text.strip().splitlines()
    assert lines[0] == "id,timestamp,category,severity,description,source,status"
    assert len(lines) > 2


def test_analytics_never_invents_savings():
    replay = [{"elapsed_s": float(i + 1), "gpu_power_w": 360.0} for i in range(10)]
    empty = analytics.summarize(replay, [], price_per_kwh=0.2, carbon_kg_per_kwh=0.4, fan_rated_w=6)
    assert empty["gpu"]["energy_wh"] == pytest.approx(1.0)            # 360 W for 10 s
    assert empty["cost"]["gpu_cost"] == pytest.approx(0.0002)
    assert empty["cost"]["gpu_co2_kg"] == pytest.approx(0.0004)
    assert empty["hardware"]["heater_energy_wh"] is None              # no telemetry -> no number
    assert empty["scenario"]["available"] is False
    assert empty["measured_savings_available"] is False

    telemetry = [{"t": float(i), "heater_power_est_w": 3.6, "fan_pwm_applied_pct": 30.0} for i in range(11)]
    full = analytics.summarize(replay, telemetry, fan_rated_w=6.0, baseline_fan_pct=100.0)
    assert full["hardware"]["heater_energy_wh"] == pytest.approx(0.01)   # 3.6 W for 10 s
    assert full["hardware"]["fan_avg_duty_pct"] == pytest.approx(30.0)
    assert full["scenario"]["source"] == "illustrative"
    assert full["scenario"]["baseline_fan_wh"] == pytest.approx(6.0 * 10 / 3600)
    assert full["scenario"]["predictive_fan_wh"] == pytest.approx(6.0 * 0.3 * 10 / 3600)
    no_price = analytics.summarize(replay, [])
    assert no_price["cost"]["gpu_cost"] is None and no_price["cost"]["gpu_co2_kg"] is None


def test_analytics_endpoint(ctx):
    client, engine = ctx
    upload(client, 40)
    client.post("/api/workload/prepare", json={})
    client.post("/api/replay/start")
    for _ in range(20):
        engine.step()
    res = client.get("/api/analytics/summary", params={"price_per_kwh": 0.15})
    assert res.status_code == 200
    assert res.json()["gpu"]["seconds"] == 20
    assert client.get("/api/analytics/summary", params={"price_per_kwh": -1}).status_code == 422


def test_websocket_pushes_status_and_only_new_rows(ctx):
    client, engine = ctx
    upload(client, 40)
    client.post("/api/workload/prepare", json={})
    client.post("/api/replay/start")
    for _ in range(3):
        engine.step()
    with client.websocket_connect("/ws/live") as ws:
        ws.send_json({"interval_ms": 250})
        first = ws.receive_json()
        assert first["type"] == "live" and first["status"]["app"] == "eco-dc"
        assert len(first["delta"]["replay"]) == 3
        engine.step()
        rows = []
        for _ in range(4):
            rows += ws.receive_json()["delta"]["replay"]
            if rows:
                break
        assert [r["elapsed_s"] for r in rows] == [4.0]


def test_frontend_routes_and_unknown_api(ctx):
    client, _ = ctx
    for route in ("/", "/monitoring", "/workload", "/prediction", "/cooling", "/energy",
                  "/visualizations", "/logs", "/help", "/settings"):
        res = client.get(route)
        assert res.status_code == 200 and "ECO-DC" in res.text
    assert client.get("/assets/app.js").text.startswith("console.log")
    missing = client.get("/api/nope")
    assert missing.status_code == 404 and missing.json()["error"]["code"] == "not_found"
    assert client.get("/../config/settings.py").status_code in (200, 404)
    assert "FIRMWARE_PROTOCOL" not in client.get("/%2e%2e/config/settings.py").text
