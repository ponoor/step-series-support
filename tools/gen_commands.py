#!/usr/bin/env python3
"""Make step-config/src/commands.json (the commands shown in the browser tool) from spec/osc-commands.yaml and
spec/command_categories.yaml.

    python tools/gen_commands.py            write the file
    python tools/gen_commands.py --check    write nothing; exit 1 if the file would change

step-config/build.py puts the file into index.html; run it after this. (build.py uses the standard library
only and cannot read YAML.)

Contents:
  firmware   version the spec was written for
  groups     {id: {title, page}}, page: that of the documentation     timings  {id: text}
  safety     {id: text}            categories  [{id, title, summary, commands: [address]}] in the order to show
  commands   address, group, category, safety, timing, description, args, response [{message, when}], see_also, boards,
             notifies (the reports it switches on);
             serial: false and reason for a command that cannot be used over USB serial,
             confirm: brake for a command that asks when the brake of the motor is enabled, note (shown above the description)
  messages   {address: {args}} of every message a board can send (to label the values of a reply)
  An argument: name, type, range, unit, values, default, all (the ID that means all motors), repeat,
  setting (the key of the configuration file, e.g. speedProfile.maxSpeed), description. `use:` of the spec is
  expanded; a default comes from the setting of the argument. A value that
  differs between the boards is {STEP400: ..., STEP800: ...}, as in the spec.

Every text is {en: ...}. To add Japanese, add "ja" to LANGS. The change history is left out (size).
`[[/address]]` in a text is a link to a command or message, `[[section.key]]` to a setting, as in the spec.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from spec import REPO_ROOT, Spec, load_categories  # noqa: E402

OUT = REPO_ROOT / "step-config" / "src" / "commands.json"
LANGS = ("en",)


def text(node: dict) -> dict:
    return {lang: node[lang].strip() for lang in LANGS if lang in node}


def argument(spec: Spec, arg: dict) -> dict:
    out = {k: arg[k] for k in ("name", "type", "range", "unit", "all", "repeat", "setting") if k in arg}
    if "values" in arg:
        out["values"] = [{"value": v["value"], **text(v)} for v in arg["values"]]
    if "value" in arg:                      # a message argument that is always the same
        out["value"] = arg["value"]
    if "setting" in arg or "default" in arg:
        per_board = {b: spec.arg_default(arg, b) for b in spec.board_names}
        per_board = {b: v for b, v in per_board.items() if v is not None}
        values = list(per_board.values())
        if len(per_board) == len(spec.board_names) and all(v == values[0] for v in values):
            out["default"] = values[0]
        elif per_board:
            out["default"] = per_board
    if "description" in arg:
        out["description"] = text(arg["description"])
    return out


def command(spec: Spec, cmd: dict, listed: dict) -> dict:
    out = {k: cmd[k] for k in ("address", "group", "timing", "boards") if k in cmd}
    out.update({k: listed[k] for k in ("category", "safety", "serial", "confirm") if k in listed})
    for k in ("reason", "note"):
        if k in listed:
            out[k] = text(listed[k])
    out["description"] = text(cmd["description"])
    out["args"] = [argument(spec, a) for a in spec.args(cmd)]
    out["response"] = [
        {"message": r} if isinstance(r, str) else
        {"message": r["message"], **({"when": text(r["when"])} if "when" in r else {})}
        for r in cmd.get("response", [])
    ]
    out["see_also"] = cmd.get("see_also", [])
    if "notifies" in cmd:
        out["notifies"] = cmd["notifies"]
    return out


def generate(spec: Spec, categories: dict | None = None) -> str:
    cats = load_categories() if categories is None else categories
    listed = {c["address"]: {**c, "category": cat["id"]} for cat in cats["categories"] for c in cat["commands"]}
    data = {
        "firmware": spec.data["firmware"],
        "groups": {k: {"title": text(g), "page": g["page"]} for k, g in spec.groups.items()},
        "timings": {k: text(v) for k, v in spec.timings.items()},
        "safety": {k: text(v) for k, v in cats["safety"].items()},
        "categories": [
            {"id": c["id"], "title": text(c["title"]), "summary": text(c["summary"]), "commands": [x["address"] for x in c["commands"]]}
            for c in cats["categories"]
        ],
        "commands": [command(spec, c, listed[c["address"]]) for c in spec.commands],
        "messages": {m["address"]: {"args": [argument(spec, a) for a in spec.args(m)]} for m in spec.messages},
    }
    return json.dumps(data, indent=1, ensure_ascii=False) + "\n"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--check", action="store_true", help="only check that the file is up to date")
    a = ap.parse_args(argv)
    want = generate(Spec.load())
    name = OUT.relative_to(REPO_ROOT)
    if a.check:
        if not OUT.exists() or OUT.read_text(encoding="utf-8") != want:
            print(f"{name} is not up to date. Run: python tools/gen_commands.py && python step-config/build.py", file=sys.stderr)
            return 1
        print(f"{name}: up to date")
        return 0
    OUT.write_text(want, encoding="utf-8", newline="\n")
    print(f"{name}: {len(want.encode('utf-8'))} bytes. Now run: python step-config/build.py")
    return 0


if __name__ == "__main__":
    sys.exit(main())
