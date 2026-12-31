import copy
import json
from pathlib import Path

import numpy as np
import pytest

from bench.fit import output_volts
from bench.registers import needed_volts, registers_for

DATA = json.loads((Path(__file__).parents[2] / "motor_data" / "ST-42BYH1684.json").read_text())


@pytest.mark.parametrize("keep, other", [(0, 1), (1, 0)])
def test_one_supply_predicts_the_other(keep, other):
    part, s = copy.deepcopy(DATA), DATA["supplies"][keep]
    part["model"].update({k: s[k] for k in ("loop_resistance_ohm", "ke_v_per_hz", "inductance_h", "dead_zone_kval")})
    part["required_voltage"] = [c for c in DATA["required_voltage"] if c["supply_v"] == s["measured_v"]]
    left_out = [c for c in DATA["required_voltage"] if c["supply_v"] == DATA["supplies"][other]["measured_v"]]
    assert len(left_out) == 3
    for c in left_out:
        volts = needed_volts(part, c["supply_v"], c["current_a"], c["speed_step_s"], with_sensor=True)
        assert np.abs(volts / c["volts"] - 1).max() < 0.05


def test_the_middle_current_is_predicted_from_the_others():
    part = copy.deepcopy(DATA)
    part["required_voltage"] = [c for c in DATA["required_voltage"] if c["current_a"] != 0.5]
    for c in DATA["required_voltage"]:
        if c["current_a"] == 0.5:
            assert needed_volts(part, c["supply_v"], 0.5, c["speed_step_s"], with_sensor=True) == pytest.approx(c["volts"], rel=0.03)


def test_measured_conditions_give_the_measured_curves():
    for c in DATA["required_voltage"]:
        r = registers_for(DATA, c["supply_v"], c["current_a"])
        assert r.basis == "measured" and r.reasons == []
        volts = output_volts(c["speed_step_s"], c["supply_v"], r.kval_run, r.int_speed, r.st_slp, r.fn_slp_acc)
        assert np.abs(volts / c["volts"] - 1).max() < 0.10


def test_basis():
    assert registers_for(DATA, 18, 0.5).basis == "interpolated"
    r = registers_for(DATA, 36, 1.0)
    assert r.basis == "extrapolated" and len(r.reasons) == 2
    r = registers_for(DATA, 48, 0.5, "powerSTEP01")
    assert r.basis == "extrapolated" and "powerSTEP01" in r.reasons[0] and "48 V" in r.reasons[1]
    r = registers_for(DATA, 24, 0.5, "powerSTEP01")  # measured supply and current, but another driver
    assert r.basis == "extrapolated" and len(r.reasons) == 1


def test_the_speed_limit_rises_with_the_supply():
    assert 1250 <= registers_for(DATA, 11.95, 0.5).limit_step_s < 1500   # measured: the curve ends between these
    assert 2500 <= registers_for(DATA, 23.91, 0.5).limit_step_s < 3000
    assert registers_for(DATA, 36, 0.5).limit_step_s is None


@pytest.mark.parametrize("supply, amps, driver", [(48, 0.5, "L6470"), (5, 0.5, "L6470"), (24, 0, "L6470"),
                                                  (24, 2.0, "L6470"), (24, 0.5, "A4988")])
def test_bad_requests_are_refused(supply, amps, driver):
    with pytest.raises(ValueError):
        registers_for(DATA, supply, amps, driver)


def test_the_sensor_of_the_bench_is_not_in_the_users_wiring():
    speed = np.array([10.0, 100.0, 1000.0])
    with_s = needed_volts(DATA, 24, 0.5, speed, with_sensor=True)
    without = needed_volts(DATA, 24, 0.5, speed)
    assert (without < with_s).all()
    assert with_s[0] / without[0] - 1 == pytest.approx(0.1 * 0.5 / (2.16 * 0.5 + 0.3), abs=0.02)   # about 5 % at low speed
    assert with_s[2] / without[2] - 1 < 0.01


def test_a_motor_without_curves_is_an_estimate():
    part = copy.deepcopy(DATA)
    part["required_voltage"] = []
    r = registers_for(part, 24, 0.5)
    assert r.basis == "estimated" and len(r.reasons) == 1
    v = registers_for(DATA, 24, 0.5)
    assert abs(r.kval_run - v.kval_run) <= 2
