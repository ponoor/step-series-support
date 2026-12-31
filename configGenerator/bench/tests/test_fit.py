import numpy as np
import pytest

from bench.fit import current, fit_model, fit_registers, output_volts

S = np.array([10, 20, 50, 100, 200, 300, 500, 700, 1000, 1500, 2000], float)


def test_model_round_trip():
    s, i = np.tile(S, 2), np.repeat([0.35, 0.7], len(S))
    f = s / 4
    v = np.hypot(2.15 * i + 0.336, 2 * np.pi * f * 6.5e-3 * i + 0.0158 * f)
    assert current(s, v, 2.15, 0.336, 0.0158, 6.5e-3) == pytest.approx(i)
    ke, ind, worst = fit_model(s, v, i, 2.15, 0.336)
    assert (ke, ind) == pytest.approx((0.0158, 6.5e-3), rel=0.01) and worst < 0.005


def test_registers_are_found_again():
    v = output_volts(S, 23.9, 16, 2349, 7, 25)
    q = fit_registers(S, v, 23.9, lambda u: current(S, u, 2.15, 0.336, 0.0158, 6.5e-3))
    assert output_volts(S, 23.9, *q) == pytest.approx(v, rel=0.01)
    assert output_volts([3000], 23.9, 200, 0, 0, 40)[0] == pytest.approx(23.9)
