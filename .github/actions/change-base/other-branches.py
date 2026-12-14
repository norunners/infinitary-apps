"""Name the commits on stdin that another branch of this repository pushed for its own check.

A branch built on a batch's or a practice version skips its other steps only
when the batch's run is sure to check it: a held batch's fix, or a change the
batch line told to rebuild on that version. Each of those adds only its own
commits over the version. A new change started on another change's approved
version, which itself sits on a batch's or practice version, carries that
change's commits too, and nothing makes the batch check it before its own
approval, so it runs every step. GitHub's record of ci.yml's runs tells the
two apart: every push of a task branch starts a run naming its head, so a
commit another branch's run named is that branch's work.

Reads the candidate commits, one full id per line, from stdin, and prints
`<commit> <branch>` for each one a ci.yml run of this repository named from a
branch other than OWN_BRANCH, the default branch or a batch branch. Exits 3
with a warning when the runs cannot all be read within the deadline, or when
there are more candidates than it reads, so the branch check runs every step.
"""

import json
import os
import sys
import threading
import urllib.parse
import urllib.request

BATCH_PREFIX = "infinitary-batch/"
# A fix or a told rebuild adds a few commits; one past this reads as another
# change's work, rather than a slow search every job waits on.
MOST = 30
# Every job of the branch check waits on this step, as on earlier-versions.py,
# whose deadline it shares. BATCH_RUNS_DEADLINE_SECONDS shortens it in tests.
DEADLINE_SECONDS = float(os.environ.get("BATCH_RUNS_DEADLINE_SECONDS", "20"))


def search(candidates, found):
    api = os.environ.get("GITHUB_API_URL", "https://api.github.com")
    repository = os.environ["GITHUB_REPOSITORY"]
    token = os.environ.get("BATCH_RUNS_TOKEN", "")
    own = {os.environ.get("OWN_BRANCH", ""), os.environ.get("DEFAULT_BRANCH") or "main"}
    named = []
    for commit in candidates:
        query = urllib.parse.urlencode({"head_sha": commit, "per_page": "100"})
        request = urllib.request.Request(
            f"{api}/repos/{repository}/actions/workflows/ci.yml/runs?{query}",
            headers={"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"},
        )
        if token:
            request.add_header("Authorization", f"Bearer {token}")
        with urllib.request.urlopen(request, timeout=DEADLINE_SECONDS) as answer:
            runs = json.load(answer)["workflow_runs"]
        for run in runs:
            branch = run.get("head_branch") or ""
            if (
                run.get("head_sha") == commit
                and (run.get("head_repository") or {}).get("full_name") == repository
                and branch not in own
                and not branch.startswith(BATCH_PREFIX)
            ):
                named.append(f"{commit} {branch}")
                break
    found["named"] = named


def main():
    candidates = [line.strip() for line in sys.stdin if line.strip()]
    if len(candidates) > MOST:
        print(
            f"::warning title=Another change's work::This branch adds {len(candidates)} commits over the "
            f"version it is built on, more than the {MOST} this check reads, so it runs every step.",
            file=sys.stderr,
        )
        sys.exit(3)
    found = {}

    def run():
        try:
            search(candidates, found)
        except Exception as error:  # noqa: BLE001 - any failure runs every step
            found["error"] = error

    # A daemon thread, so a read still arriving at the deadline is abandoned
    # when the script exits rather than holding the step open.
    worker = threading.Thread(target=run, daemon=True)
    worker.start()
    worker.join(DEADLINE_SECONDS)
    if "named" not in found:
        reason = found.get("error") or f"no answer within {DEADLINE_SECONDS:g} seconds"
        print(
            f"::warning title=Branch runs unread::Could not read whose checks named this branch's commits "
            f"({reason}), so this check runs every step.",
            file=sys.stderr,
        )
        sys.exit(3)
    for line in found["named"]:
        print(line)


main()
