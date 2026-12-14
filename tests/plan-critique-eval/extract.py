"""Pull each run's verdict, usage, minutes and any read outside its case folder from the saved streams."""
import glob, json, os, re, sys

# The eval's working folder, as run-one.sh names it.
BASE = os.environ["PLAN_CRITIQUE_EVAL_DIR"]
RUNS = BASE + "/runs"
wording = sys.argv[1] if len(sys.argv) > 1 else "v1"

rows = []
for stream in sorted(glob.glob(f"{RUNS}/{wording}-*.stream.jsonl")):
    name = os.path.basename(stream).replace(".stream.jsonl", "")
    _, arm, case = name.split("-")
    case_dir = f"{BASE}/{'cases2' if wording == 'v3' else 'cases'}/{case}"
    result = None
    tools = 0
    outside = []
    for line in open(stream):
        try:
            ev = json.loads(line)
        except Exception:
            continue
        if ev.get("type") == "assistant":
            for block in ev.get("message", {}).get("content", []):
                if block.get("type") == "tool_use":
                    tools += 1
                    inp = block.get("input", {})
                    for k in ("file_path", "path"):
                        p = inp.get(k)
                        if p and os.path.isabs(p) and not p.startswith(case_dir):
                            outside.append(p)
        if ev.get("type") == "result":
            result = ev
    timing = json.load(open(f"{RUNS}/{name}.timing.json")) if os.path.exists(f"{RUNS}/{name}.timing.json") else {}
    verdict = None
    if result and result.get("result"):
        text = result["result"]
        m = re.search(r"\{[\s\S]*\}\s*$", text.strip())
        # take the last top-level JSON object in the answer
        starts = [i for i, ch in enumerate(text) if ch == "{"]
        for i in starts:
            try:
                verdict = json.loads(text[i:].strip().rstrip("`").strip())
                break
            except Exception:
                continue
    usage = (result or {}).get("usage", {})
    row = {
        "run": name, "case": case, "arm": arm,
        "minutes": round(timing.get("seconds", 0) / 60, 1),
        "turns": (result or {}).get("num_turns"),
        "tool_calls": tools,
        "input": usage.get("input_tokens"), "output": usage.get("output_tokens"),
        "cache_read": usage.get("cache_read_input_tokens"), "cache_write": usage.get("cache_creation_input_tokens"),
        "cost_usd": (result or {}).get("total_cost_usd"),
        "outside_reads": outside,
        "verdict": (verdict or {}).get("verdict"),
        "findings": (verdict or {}).get("findings", []),
        "checked": (verdict or {}).get("checked", []),
        "parsed": verdict is not None,
    }
    rows.append(row)
    json.dump(row, open(f"{RUNS}/{name}.verdict.json", "w"), indent=1)

for r in rows:
    counts = {}
    for f in r["findings"]:
        counts[f.get("seriousness")] = counts.get(f.get("seriousness"), 0) + 1
    print(f"{r['run']}: {r['minutes']} min, turns {r['turns']}, tools {r['tool_calls']}, out {r['output']}, "
          f"in {r['input']}, cache read {r['cache_read']}, write {r['cache_write']}, ${r['cost_usd']}, "
          f"verdict {r["verdict"]} {counts}, checked {len(r["checked"])} ({sum(1 for c in r["checked"] if c.get("holds") is False)} fail), outside {len(r['outside_reads'])}, parsed {r['parsed']}")
