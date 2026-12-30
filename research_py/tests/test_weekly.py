import pandas as pd

from quant.weekly_picks import COST, START, account, risky_on


def test_a_list_is_bought_only_after_the_day_it_was_recorded():
    days = pd.to_datetime(["2027-01-01", "2027-01-04", "2027-01-05"])
    close = pd.DataFrame({"A": [100.0, 110.0, 121.0]}, index=days)
    opens = pd.DataFrame({"A": [100.0, 100.0, 110.0]}, index=days)
    nifty = pd.Series([1000.0, 1000.0, 1000.0], index=days)
    a = account([{"date": "2027-01-01", "recorded": "2027-01-01", "picks": ["A"]}], close, opens, nifty)
    assert [d for d, _ in a["curve"]] == list(days[1:])
    assert abs(a["worth"] - START * (1.1 - COST) * 1.1) < 1e-6
    assert account([{"date": "2027-01-05", "recorded": "2027-01-05", "picks": ["A"]}], close, opens, nifty) is None


def test_crash_list_counts_only_just_after_its_date(tmp_path):
    f = tmp_path / "crash.json"
    f.write_text('{"asOf": "2026-12-29", "third": ["SBC"]}')
    assert risky_on(pd.Timestamp("2027-01-01"), f) == {"SBC"}
    assert risky_on(pd.Timestamp("2026-12-28"), f) == set()
    assert risky_on(pd.Timestamp("2027-01-10"), f) == set()
