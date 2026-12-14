"""Build critic inputs for the captain-corrections eval, read-only from the app's record.

Correction cases: the plan card version the captain replied under, the task's brief words plus the card's thread
before that reply, the planner's last report before the reply, and the code at main when that version went up.
Clean cases: plan cards approved with no message in their thread, as first shown.
"""
import json, os, sqlite3, subprocess, sys, shutil

# INFINITARY_HOME is the app's data folder, whose record it reads read-only; PLAN_CRITIQUE_EVAL_DIR the eval's
# working folder; PLAN_CRITIQUE_EVAL_REPO a clone of this repository with both mains fetched.
APP = os.environ["INFINITARY_HOME"]
TEMP = os.environ["PLAN_CRITIQUE_EVAL_DIR"]
REPO = os.environ["PLAN_CRITIQUE_EVAL_REPO"]
OLD_MAIN = "backup/main-before-infinitary-apps-sync"

CORRECTIONS = {  # case id: captain message id
    "k01": 9124, "k02": 8904, "k03": 8155, "k04": 8098, "k05": 8076, "k06": 7260, "k07": 6811,
    "k08": 6696, "k09": 6347, "k10": 6313, "k11": 5824, "k12": 7235, "k13": 4884, "k14": 7053,
}
CLEAN = {
    "n1": "card-d21e28cf-plan-one-project-across-computers", "n2": "card-85d27dfc-overlay-windows-linux-plan",
    "n3": "card-df8ce714-plan-merge-card-files", "n4": "card-decb365c-inf-7877-keyboard-gaps-plan",
    "n5": "card-6fbbbdc8-decision-models-plan",
}

db = sqlite3.connect(f"file:{APP}/firstmate.db?mode=ro", uri=True)


def main_at(ms):
    # The current main's history starts on 2026-11-20; earlier versions live on the kept pre-sync main.
    for ref in ("origin/main", OLD_MAIN):
        out = subprocess.run(["git", "-C", REPO, "rev-list", "-1", "--first-parent", f"--before=@{ms // 1000}", ref],
                             capture_output=True, text=True, check=True).stdout.strip()
        if out:
            return out[:10]
    raise SystemExit(f"no main commit before {ms}")


def words_of(task_id):
    r = db.execute("select text from v_task_events_v1 where task_id=? and kind='briefed' order by at limit 1",
                   (task_id,)).fetchone()
    w = (r[0] if r else "").split("\nConstraints:")[0].strip()
    return w.replace("The user's words, verbatim - these outrank every elaboration below, including your own:",
                     "The person's own words:")


def build(cid, card, task_id, body, shown_at, before, thread):
    d = f"{TEMP}/cases2/{cid}"
    if os.path.exists(d):
        shutil.rmtree(d)
    os.makedirs(d + "/critique/evidence")
    commit = main_at(shown_at)
    rep = db.execute("select at, text from v_task_events_v1 where task_id=? and kind='report' and at <= ? "
                     "order by at desc limit 1", (task_id, before)).fetchone()
    words = words_of(task_id)
    if thread:
        words += "\n\nThe thread on this plan card so far, oldest first:\n" + "\n".join(thread)
    open(d + "/critique/captain-words.md", "w").write(words + "\n")
    open(d + "/critique/plan-card.html", "w").write(body)
    open(d + "/critique/planner-report.md", "w").write(rep[1] if rep else "(The planner sent no report before this card.)\n")
    os.makedirs(d + "/repo")
    subprocess.run(f"git -C '{REPO}' archive {commit} | tar -x -C '{d}/repo'", shell=True, check=True)
    return {"card": card, "commit": commit, "shown_at": shown_at, "report_at": rep[0] if rep else None,
            "card_bytes": len(body), "thread_lines": len(thread)}


def main():
    only = set(sys.argv[1:])
    meta = {}
    for cid, mid in CORRECTIONS.items():
        if only and cid not in only:
            continue
        card, at = db.execute("select card_id, at from card_messages where id=?", (mid,)).fetchone()
        task_id = db.execute("select task_id from cards where id=?", (card,)).fetchone()[0]
        # A revision row holds a version's body until replaced_at; the version shown at the reply is the first one
        # replaced after it, else the card's current body. It went up when the version before it was replaced.
        rev = db.execute("select revision, body from card_revisions where card_id=? and replaced_at > ? order by revision limit 1",
                         (card, at)).fetchone()
        created = db.execute("select created_at from cards where id=?", (card,)).fetchone()[0]
        if rev:
            body = rev[1]
            prev = db.execute("select replaced_at from card_revisions where card_id=? and revision=?", (card, rev[0] - 1)).fetchone()
        else:
            body = db.execute("select body from cards where id=?", (card,)).fetchone()[0]
            prev = db.execute("select max(replaced_at) from card_revisions where card_id=?", (card,)).fetchone()
        shown_at = prev[0] if prev and prev[0] else created
        thread = []
        for who, text in db.execute("select who, text from card_messages where card_id=? and id < ? and who in ('captain','crewmate') order by id",
                                    (card, mid)):
            text = text.split("\nCurrent settings")[0].strip()
            if text:
                thread.append(f"- {'The person' if who == 'captain' else 'The planner'}: {text}")
        meta[cid] = build(cid, card, task_id, body, shown_at, at, thread) | {"message": mid}
        print(cid, meta[cid]["commit"], meta[cid]["card_bytes"], len(thread))
    for cid, card in CLEAN.items():
        if only and cid not in only:
            continue
        task_id, body, created = db.execute("select task_id, body, created_at from cards where id=?", (card,)).fetchone()
        first = db.execute("select body, created_at from card_revisions where card_id=? order by revision limit 1", (card,)).fetchone()
        if first:
            body, created = first
        meta[cid] = build(cid, card, task_id, body, created, created + 15 * 60 * 1000, [])
        print(cid, meta[cid]["commit"], meta[cid]["card_bytes"])
    p = TEMP + "/cases2/cases.json"
    old = json.load(open(p)) if os.path.exists(p) else {}
    old.update(meta)
    json.dump(old, open(p, "w"), indent=1)


main()
