# Runs the Linux packages' own updater (packaging/linux/updater/infinitary-update),
# as rendered for a package, against cases read from standard input, one JSON
# list, and prints one JSON answer per case (src/core/update/rootUpdater.program.test.ts).
#
# A case that sets an environment loads the rendered program afresh under it,
# so a read of the environment as the program loads counts; the others share
# one load under an empty environment. Each calls main with its arguments. Only the program's edges are stood in: the
# network (urllib.request.build_opener and the system's certificates), the root install (subprocess.run),
# this computer's chip (os.uname) and the package's kind file. The release
# source answers each of the case's `sidecars` at its own address - its text,
# or for a number that HTTP status, 0 being a read that timed out - nothing
# (404) at any other `.sha256` address, and the case's package bytes at any
# other address, so an address the program should never read still
# installs, and shows.
import hashlib
import importlib.util
import io
import json
import os
import socket
import sys
import urllib.error
import urllib.request
from importlib.machinery import SourceFileLoader

program = sys.argv[1]
real_environ = dict(os.environ)


class Https:
    def __init__(self, context=None):
        self.context = context


class Answer(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()


def load():
    loader = SourceFileLoader("infinitary_update_case", program)
    module = importlib.util.module_from_spec(importlib.util.spec_from_loader(loader.name, loader))
    loader.exec_module(module)
    return module


# The program loaded once with an empty environment, for the cases that set none.
loaded = None


def run(case, scratch):
    opened = []
    proxies = []
    installs = []
    kind_file = os.path.join(scratch, "package-type")
    with open(kind_file, "w", encoding="utf-8") as named:
        named.write(case["kind"] + "\n")

    class Opener:
        def open(self, request, timeout=None):
            url = request.full_url
            opened.append(url)
            sidecars = case.get("sidecars") or {}
            if url in sidecars:
                said = sidecars[url]
                if said == 0:
                    raise urllib.error.URLError(socket.timeout("timed out"))
                if isinstance(said, int):
                    raise urllib.error.HTTPError(url, said, "answered " + str(said), {}, None)
                return Answer(said.encode("utf-8"))
            if url.endswith(".sha256"):
                raise urllib.error.HTTPError(url, 404, "not found", {}, None)
            return Answer(bytes.fromhex(case["served"]))

    def build_opener(*handlers):
        for handler in handlers:
            if isinstance(handler, urllib.request.ProxyHandler):
                proxies.append(dict(handler.proxies))
        return Opener()

    def subprocess_run(args, **_):
        with open(args[4], "rb") as package:
            installs.append(
                {"sha256": hashlib.sha256(package.read()).hexdigest(), "said": args[5], "kind": args[6]}
            )

        class Done:
            returncode = 0

        return Done()

    class Uname:
        machine = case["machine"]

    os.environ.clear()
    os.environ.update(case["env"])
    module = load() if case["env"] or loaded is None else loaded
    module.PACKAGE_TYPE = kind_file
    module.urllib.request.build_opener = build_opener
    module.subprocess.run = subprocess_run
    module.os.uname = lambda: Uname()
    # Reading the system's certificates takes milliseconds a connection; none is made.
    module.ssl.create_default_context = lambda: None
    module.urllib.request.HTTPSHandler = Https
    out = io.StringIO()
    saved = sys.stdout
    sys.stdout = out
    try:
        code = module.main(case["argv"])
    finally:
        sys.stdout = saved
        os.environ.clear()
        os.environ.update(real_environ)
    return {
        "code": code,
        "out": out.getvalue(),
        "opened": opened,
        "proxies": proxies,
        "installs": installs,
    }


def main():
    scratch = sys.argv[2]
    original_build_opener = urllib.request.build_opener
    original_https = urllib.request.HTTPSHandler
    import subprocess

    original_run = subprocess.run
    original_uname = os.uname
    import ssl

    original_context = ssl.create_default_context
    global loaded
    os.environ.clear()
    loaded = load()
    os.environ.update(real_environ)
    answers = []
    for case in json.load(sys.stdin):
        try:
            answers.append(run(case, scratch))
        finally:
            urllib.request.build_opener = original_build_opener
            urllib.request.HTTPSHandler = original_https
            subprocess.run = original_run
            os.uname = original_uname
            ssl.create_default_context = original_context
    json.dump(answers, sys.stdout)


main()
