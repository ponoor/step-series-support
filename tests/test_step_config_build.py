"""The generated files of the browser tool: step-config/src/commands.json and step-config/index.html."""
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))

import gen_commands  # noqa: E402
from spec import Spec  # noqa: E402

DATA = json.loads(gen_commands.OUT.read_text(encoding="utf-8"))


def test_commands_json_is_up_to_date():
    assert gen_commands.main(["--check"]) == 0


def test_commands_json_has_every_command_and_no_japanese_or_history():
    spec = Spec.load()
    assert [c["address"] for c in DATA["commands"]] == [c["address"] for c in spec.commands]
    text = json.dumps(DATA, ensure_ascii=False)
    assert '"ja"' not in text and '"changes"' not in text and '"use"' not in text
    assert not re.search(r"[\u3040-\u30ff\u4e00-\u9fff]", text)
    for c in DATA["commands"]:
        timing = c["timing"] if isinstance(c["timing"], list) else [c["timing"]]
        assert c["group"] in DATA["groups"] and set(timing) <= set(DATA["timings"]) and c["description"]["en"]
        for r in c["response"]:
            assert r["message"] in DATA["messages"] or any(r["message"] == x["address"] for x in DATA["commands"])


def test_commands_json_arguments():
    by = {c["address"]: c for c in DATA["commands"]}
    motor, speed = by["/run"]["args"]
    assert motor["name"] == "motorID" and motor["range"] == {"STEP400": [1, 4], "STEP800": [1, 8]} and motor["all"] == 255
    assert (speed["type"], speed["range"], speed["unit"]) == ("float", [-15625, 15625], "step/s")
    spec = Spec.load()
    acc = by["/setSpeedProfile"]["args"][1]
    assert acc["default"] == spec.setting("speedProfile.acc")["default"]


def test_commands_json_names_the_setting_of_an_argument():
    """The key of the configuration file that an argument changes: the Test run tab writes its values there."""
    by = {c["address"]: {a["name"]: a.get("setting") for a in c.get("args", [])} for c in DATA["commands"]}
    assert by["/setSpeedProfile"] == {"motorID": None, "acc": "speedProfile.acc", "dec": "speedProfile.dec", "maxSpeed": "speedProfile.maxSpeed"}
    assert by["/setMinSpeed"]["minSpeed"] == "speedProfile.minSpeed"
    assert by["/setRunKval"]["runKVAL"] == "voltageMode.KVAL_RUN" and by["/setRunTval"]["runTVAL"] == "currentMode.TVAL_RUN"


def test_commands_json_has_the_categories():
    by = {c["address"]: c for c in DATA["commands"]}
    assert sorted(a for cat in DATA["categories"] for a in cat["commands"]) == sorted(by)
    for cat in DATA["categories"]:
        assert cat["title"]["en"] and cat["summary"]["en"] and all(by[a]["category"] == cat["id"] for a in cat["commands"])
    assert {c["safety"] for c in DATA["commands"]} == set(DATA["safety"])
    assert [(c["address"], c["serial"], bool(c["reason"]["en"])) for c in DATA["commands"] if "serial" in c] == [("/setDestIp", False, True)]
    assert DATA["groups"]["motion"]["page"] == "motor-control"


# Commands that start a motor when they come over USB serial: the table in chapter 3 of REPORT_serial_osc.md of the firmware
# (every call of commitMotionStart(), and the targets of the servo mode).
MOTION = """/run /runRaw /move /goTo /goToDir /goHome /goMark /goUntil /goUntilRaw /releaseSw /homing /combine/run /combine/runRaw
    /combine/move /combine/goTo /combine/goToDir /enableServoMode /setTargetPosition /setTargetPositionList""".split()


def test_safety_of_the_commands():
    by = {c["address"]: c["safety"] for c in DATA["commands"]}
    assert sorted(a for a, s in by.items() if s == "motion") == sorted(MOTION)
    assert {a for a, s in by.items() if s == "sd_write"} == {"/saveConfig"}
    assert {a for a, s in by.items() if s == "reset"} == {"/resetDevice", "/resetMotorDriver"}
    assert all(s in ("query", "debug") for a, s in by.items() if a.startswith("/get"))
    assert all(a.startswith("/get") for a, s in by.items() if s in ("query", "debug"))


def test_every_command_has_to_be_in_one_category():
    import copy

    import validate_spec
    from spec import load_categories
    spec, good = Spec.load(), load_categories()

    def errors(change):
        data, rep = copy.deepcopy(good), validate_spec.Report()
        change(data["categories"])
        validate_spec.check_categories(spec, rep, data)
        return rep.errors
    first = lambda cats: cats[0]["commands"]
    assert errors(lambda cats: None) == []
    assert errors(lambda cats: first(cats).pop(0)) == ["command_categories: /run is in no category"]
    assert errors(lambda cats: cats[1]["commands"].append({"address": "/run", "safety": "motion"})) == ["command_categories: /run is listed 2 times"]
    assert errors(lambda cats: first(cats).append({"address": "/nothing", "safety": "stop"})) == ["command_categories: /nothing is not in commands"]
    assert "is not one of" in errors(lambda cats: first(cats)[0].update(safety="harmless"))[0]
    assert "reason" in errors(lambda cats: first(cats)[0].update(serial=False))[0]
    assert "is not one of" in errors(lambda cats: first(cats)[0].update(confirm="always"))[0]
    assert errors(lambda cats: first(cats)[0].update(confirm="brake", note={"en": "A note."})) == []
    assert errors(lambda cats: first(cats)[0].update(note="A note."))


def test_the_confirmation_and_the_notes_are_in_commands_json():
    from spec import load_categories
    listed = {c["address"]: c for cat in load_categories()["categories"] for c in cat["commands"]}
    assert {a for a, c in listed.items() if "confirm" in c} == {"/free"}
    assert {a for a, c in listed.items() if "note" in c} == {"/activate", "/free"}
    for c in DATA["commands"]:
        assert {k: c.get(k) for k in ("confirm", "note")} == {k: listed[c["address"]].get(k) for k in ("confirm", "note")}


def test_ja_can_be_added(monkeypatch):
    monkeypatch.setattr(gen_commands, "LANGS", ("en", "ja"))
    d = json.loads(gen_commands.generate(Spec.load()))
    assert d["commands"][0]["description"].keys() == {"en", "ja"}


@pytest.fixture
def tool(tmp_path):
    shutil.copytree(ROOT / "step-config", tmp_path / "t", ignore=shutil.ignore_patterns("tests", "__pycache__"))
    return tmp_path / "t"


def run(tool, *args):      # -I: only the standard library
    return subprocess.run([sys.executable, "-I", str(tool / "build.py"), *args], capture_output=True, text=True, encoding="utf-8")


def test_index_html_is_up_to_date_and_built_the_same_again(tool):
    first = (tool / "index.html").read_bytes()
    assert run(tool, "--check").returncode == 0
    assert run(tool).returncode == 0 and (tool / "index.html").read_bytes() == first


def test_check_finds_a_change(tool):
    src = tool / "src/js/osc.js"
    src.write_text(src.read_text(encoding="utf-8") + "// changed\n", encoding="utf-8")
    r = run(tool, "--check")
    assert r.returncode == 1 and "// changed" in r.stderr
    assert run(tool).returncode == 0 and run(tool, "--check").returncode == 0


@pytest.mark.parametrize("line", ["import x from './y.js';", "import './y.js';", "import{a} from 'b';", "  export const a = 1;",
                                  "export default 1;", "export { a };", "const a = '</script>';", "const a = '</SCRIPT x';", "// <!-- x"])
def test_build_refuses(tool, line):
    src = tool / "src/js/osc.js"
    src.write_text(src.read_text(encoding="utf-8") + line + "\n", encoding="utf-8")
    before = (tool / "index.html").read_bytes()
    r = run(tool)
    assert r.returncode != 0 and "js/osc.js:" in r.stderr and (tool / "index.html").read_bytes() == before


def test_build_refuses_a_source_that_is_not_listed(tool):
    (tool / "src/js/new.js").write_text("// x\n", encoding="utf-8")
    r = run(tool)
    assert r.returncode != 0 and "js/new.js" in r.stderr
