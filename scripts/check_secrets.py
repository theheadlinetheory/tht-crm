#!/usr/bin/env python3
"""Fail when a tracked file holds something that looks like a key.

  python3 scripts/check_secrets.py [repo folder]     scan the files git tracks
  python3 scripts/check_secrets.py --self-test

Prints the file, the line and the kind of key, never the key. A value that is public by design is allowed by the
first 16 characters of its SHA-256 (see ALLOWED). A key that was ever committed must be replaced at the vendor:
deleting the line does not remove it from git's history. Standard library only.
"""
import hashlib, math, re, subprocess, sys
from pathlib import Path

KINDS = {
    "jwt": r"eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}",
    "slack": r"\bxox[abeprs]-[0-9][A-Za-z0-9-]{20,}|hooks\.slack\.com/services/T[A-Za-z0-9/]{20,}",
    "stripe": r"\b(?:sk|rk)_live_[A-Za-z0-9]{16,}|\bwhsec_[A-Za-z0-9]{24,}",
    "google": r"\bAIza[0-9A-Za-z_-]{35}|\bGOCSPX-[A-Za-z0-9_-]{20,}|\b1//0[A-Za-z0-9_-]{30,}",
    "github": r"\bgh[pousr]_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{30,}",
    "supabase": r"\bsbp_[a-f0-9]{30,}|\bsb_secret_[A-Za-z0-9_-]{20,}",
    "ai": r"\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}",
    "ghl": r"\bpit-[0-9a-f]{8}-[0-9a-f-]{27}",
    "private key": r"-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----(?:\\n|\s)*[A-Za-z0-9+/=]{40,}",
    "url key": r"[?&](?:api_?key|token|secret)=([A-Za-z0-9_-]{20,})",
    "slack app": r"\bxapp-[0-9]-[A-Za-z0-9-]{20,}",
    "stripe test": r"\b(?:sk|rk)_test_[A-Za-z0-9]{16,}",
    "database url": r"\bpostgres(?:ql)?://[^:\s/'\"]+:([^@\s$<{\[\]'\"]{8,})@",
}
# NAME = 'value' where the name says it is a key and the value looks random.
NAMED = re.compile(r"""(?i)\b[\w-]*(?:api_?key|_key|secret|token|passw(?:or)?d|_sid)["']?\s*[:=]\s*["'`]?([A-Za-z0-9_\-./+=:]{20,})""")
KINDS = {k: re.compile(v) for k, v in KINDS.items()}
# Places where a value is only a key if it looks random: a written-out header, or a `|| 'value'` fallback.
LOOSE = {
    "auth header": re.compile(r"""\b(?:Bearer|Basic)\s+([A-Za-z0-9+/=_\-.:]{20,})"""),
    "fallback": re.compile(r"""(?:\|\||\?\?)\s*["'`]([A-Za-z0-9+/=_\-:]{20,})["'`]"""),
}

ALLOWED = {
    "b679437183bb04fc": "Supabase anon key: public by design, the access rules are the gate",
    "f0bc0564beaa365f": "Google Maps browser key: limited to our site in the Google console",
}
SKIP = re.compile(r"(^|/)(package-lock\.json|deno\.lock)$|\.(zip|png|jpe?g|gif|svg|ico|pdf|kml|woff2?|min\.js)$")


def allowed(v):
    return hashlib.sha256(v.encode()).hexdigest()[:16] in ALLOWED


def random_looking(v):
    if not re.search(r"\d", v) or not re.search(r"[A-Za-z]", v) or re.search(r"\.(ts|js|py|sql|com|html)\b|^https?:|[a-z]{12,}", v):
        return False
    n = len(v)
    return -sum(v.count(c) / n * math.log2(v.count(c) / n) for c in set(v)) >= 2.8


def scan(text):
    found = []
    for i, line in enumerate(text.splitlines(), 1):
        hit = None
        for kind, rx in KINDS.items():
            for m in rx.finditer(line):
                if not allowed(m[1] if rx.groups and m[1] else m[0]):
                    hit = kind
        if not hit:
            for m in NAMED.finditer(line):
                if random_looking(m[1]) and not allowed(m[1]):
                    hit = "named key"
        if not hit:
            for kind, rx in LOOSE.items():
                for m in rx.finditer(line):
                    # A fallback is often a sheet or folder id: it counts only where the line talks about a key.
                    if kind == "fallback" and not re.search(r"(?i)key|secret|token|passw|auth", line[:m.start()]):
                        continue
                    if random_looking(m[1]) and not allowed(m[1]):
                        hit = kind
        if hit:
            found.append((i, hit))
    return found


def self_test():
    h = hashlib.sha256(b"x").hexdigest()
    bad = [f"const API_KEY = '{h[:40]}';", "SLACK=xoxb-" + "1234567890-" + h[:24], f"https://v.example/x?api_key={h[:39]}",
           "GEO_KEY = '" + h[:39].translate(str.maketrans("fedc98", "16a663")) + "'", "a = 'sk_live_" + h[:24] + "'", f"JUSTCALL_API_SECRET={h[:40]}", "eyJ" + h[:30] + ".eyJ" + h[:30] + "." + h[:20],
           "-H 'Authorization: Bearer " + h[:32] + "'", "Basic " + h[:40], "const k = env.AUTH || '" + h[:32] + "';", "xapp-1-" + h[:30],
           "sk_test_" + h[:24], "postgresql://postgres:" + h[:16] + "@db.example.com:5432/postgres"]
    good = ["const KEY = Deno.env.get('JUSTCALL_API_KEY') ?? '';", "GEOCODIO_KEY=<not kept in git>", "api_key=${process.env.GEOCODIO_KEY}",
            "key: 'cold_call_sdr_assign_switched'", "SLACK_BOT_TOKEN=\"xoxb-your-token-here\"", "'-----BEGIN PRIVATE KEY-----'", "SHEET_ID = 'abc'",
            "Authorization: `Bearer ${token}`", "Authorization: Bearer <your-api-key-goes-here>", "const u = x || 'cold_call_sdr_assign';", "SHEET_ID = env.SHEET_ID || '" + h[:32] + "';",
            "postgresql://postgres:[YOUR-PASSWORD]@db.example.com/postgres"]
    for s in bad:
        assert scan(s), "missed: " + s[:20]
    for s in good:
        assert not scan(s), "false alarm: " + s
    print("self-test ok")


def main():
    if "--self-test" in sys.argv:
        return self_test()
    root = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
    files = subprocess.run(["git", "-C", str(root), "ls-files", "-z"], capture_output=True, text=True, check=True).stdout.split("\0")
    n = 0
    for f in filter(None, files):
        if SKIP.search(f) or not (root / f).is_file():
            continue
        for line, kind in scan((root / f).read_text(errors="ignore")):
            print(f"{f}:{line}: {kind}")
            n += 1
    if n:
        sys.exit(f"{n} possible key(s). Move the value to a secret and replace it at the vendor.")
    print(f"no keys found in {len(files) - 1} files")


main()
