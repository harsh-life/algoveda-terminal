import json

from quant import library as L


def test_failed_download_keeps_the_old_copy(tmp_path, monkeypatch):
    monkeypatch.setattr(L, "DIR", tmp_path)
    old = tmp_path / "a.b.csv"
    old.write_text("x")

    def fail(url, tries=3):
        raise OSError("server away")

    monkeypatch.setattr(L, "get", fail)
    d = {"id": "a.b", "files": [{"format": "csv", "url": "u", "generated_at": "2099-01-01T00:00:00Z"}]}
    assert L.fetch(d) == old and old.read_text() == "x"


def test_a_part_that_cannot_be_made_keeps_what_was_there(tmp_path, monkeypatch):
    monkeypatch.setattr(L, "OUT", tmp_path / "library.json")
    assert L.before("funds", {}) == {}
    L.OUT.write_text(json.dumps({"funds": {"rows": [1]}}))
    assert L.before("funds", {}) == {"rows": [1]}


def test_work_is_redone_only_when_the_file_changes(tmp_path, monkeypatch):
    monkeypatch.setattr(L, "DIR", tmp_path)
    f = tmp_path / "in.csv"
    f.write_text("1")
    calls = []
    make = lambda: calls.append(1) or len(calls)
    assert L.cached("n", [f], make) == 1
    assert L.cached("n", [f], make) == 1
    f.write_text("22")
    assert L.cached("n", [f], make) == 2
