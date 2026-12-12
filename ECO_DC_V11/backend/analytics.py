"""Energy analytics for ECO-DC.

Every figure is tagged with its provenance:
  measured     - read directly from a data source (the workload CSV, ESP32 telemetry)
  estimate     - calculated from measured values and documented constants
  assumption   - a number the user typed in
  illustrative - a what-if scenario; not a measurement and not a saving

The prototype has no certified power meter. Heater watts are the firmware's
12 V / 15 ohm duty estimate. Fan PWM duty is not electrical power.
"""
from __future__ import annotations

import math
from typing import Any


def _finite(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def summarize(replay: list[dict[str, Any]], telemetry: list[dict[str, Any]], *,
              price_per_kwh: float | None = None,
              carbon_kg_per_kwh: float | None = None,
              fan_rated_w: float | None = None,
              baseline_fan_pct: float = 100.0,
              from_s: float | None = None,
              to_s: float | None = None) -> dict[str, Any]:
    def in_range(sec: float | None) -> bool:
        if sec is None:
            return False
        if from_s is not None and sec < from_s:
            return False
        if to_s is not None and sec > to_s:
            return False
        return True

    rows = [r for r in replay if in_range(_finite(r.get("elapsed_s")))]
    # Each replay row is one complete one-second bin of GPU-reported power.
    powers = [p for p in (_finite(r.get("gpu_power_w")) for r in rows) if p is not None]
    gpu_wh = sum(powers) / 3600.0
    gpu = {
        "seconds": len(powers),
        "energy_wh": gpu_wh if powers else None,
        "avg_power_w": (sum(powers) / len(powers)) if powers else None,
        "peak_power_w": max(powers) if powers else None,
        "source": "estimate",
        "basis": "Sum of GPU-reported power in the replayed CSV rows (1 s each). GPU only, not facility power.",
    }

    samples = [t for t in telemetry if in_range(_finite(t.get("replay_s")))] if (
        from_s is not None or to_s is not None) else list(telemetry)
    heater_wh = 0.0
    fan_duty_s = 0.0
    hw_seconds = 0.0
    prev = None
    for sample in samples:
        t = _finite(sample.get("t"))
        if t is None:
            continue
        if prev is not None:
            dt = t - prev[0]
            if 0 < dt <= 5.0:  # ignore gaps: no telemetry means no claim
                hw_seconds += dt
                watts = _finite(prev[1].get("heater_power_est_w"))
                if watts is not None:
                    heater_wh += watts * dt / 3600.0
                duty = _finite(prev[1].get("fan_pwm_applied_pct"))
                if duty is not None:
                    fan_duty_s += duty / 100.0 * dt
        prev = (t, sample)
    has_hw = hw_seconds > 0
    hardware = {
        "seconds": hw_seconds,
        "heater_energy_wh": heater_wh if has_hw else None,
        "fan_avg_duty_pct": (fan_duty_s / hw_seconds * 100.0) if has_hw else None,
        "source": "estimate",
        "basis": "Firmware heater estimate (12 V, 15 ohm, applied PWM duty) integrated over received telemetry. Test-rig heater only.",
    }

    price = _finite(price_per_kwh)
    carbon = _finite(carbon_kg_per_kwh)
    cost = {
        "gpu_cost": gpu_wh / 1000.0 * price if (price is not None and powers) else None,
        "gpu_co2_kg": gpu_wh / 1000.0 * carbon if (carbon is not None and powers) else None,
        "source": "estimate",
        "basis": "GPU energy estimate multiplied by your electricity price and carbon factor (assumptions).",
    }

    rated = _finite(fan_rated_w)
    base_pct = _finite(baseline_fan_pct)
    base_pct = 100.0 if base_pct is None else max(0.0, min(100.0, base_pct))
    scenario: dict[str, Any] = {
        "available": False,
        "source": "illustrative",
        "reason": None,
        "basis": "Illustrative only: assumes fan electrical power scales linearly with PWM duty from the rated watts you entered. Not a measurement and not a verified saving.",
    }
    if rated is None or rated <= 0:
        scenario["reason"] = "Enter the fan's rated power to see an illustrative comparison."
    elif not has_hw:
        scenario["reason"] = "No ESP32 fan telemetry in this period, so there is no applied fan duty to compare."
    else:
        predictive_wh = rated * fan_duty_s / 3600.0
        baseline_wh = rated * (base_pct / 100.0) * hw_seconds / 3600.0
        scenario.update({
            "available": True,
            "predictive_fan_wh": predictive_wh,
            "baseline_fan_wh": baseline_wh,
            "difference_wh": baseline_wh - predictive_wh,
            "baseline_fan_pct": base_pct,
            "fan_rated_w": rated,
        })

    return {
        "period": {"from_s": from_s, "to_s": to_s},
        "gpu": gpu,
        "hardware": hardware,
        "cost": cost,
        "scenario": scenario,
        "assumptions": {
            "price_per_kwh": price,
            "carbon_kg_per_kwh": carbon,
            "fan_rated_w": rated,
            "baseline_fan_pct": base_pct,
        },
        "measured_savings_available": False,
        "measured_savings_note": "Measured kWh savings need a power meter and a recorded baseline run. Neither exists in this prototype, so no saving is claimed.",
    }
