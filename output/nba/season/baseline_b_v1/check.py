"""Verify the frozen NBA B sample and compare an optional subset CSV."""
import argparse
import csv
import hashlib
import io
from pathlib import Path

ROOT = Path(__file__).resolve().parent
HASH = "83bcdef61dc7f00d6822c3d860a12d39d69b13727ec50710aaf52e3b7b88c619"

def baseline():
    text = (ROOT / "signals.csv").read_text(encoding="utf-8-sig")
    if hashlib.sha256(text.encode()).hexdigest() != HASH:
        raise ValueError("Frozen sample changed")
    rows = list(csv.DictReader(io.StringIO(text)))
    if len(rows) != 201 or len({r["game"] for r in rows}) != 201:
        raise ValueError("Unexpected sample size or duplicate")
    for r in rows:
        p, y = float(r["p"]), int(float(r["win"]))
        if not (0.85 <= float(r["low"]) <= p < 0.86
                and float(r["quarter"]) in (2,3,4) and float(r["left"]) >= 360
                and 0 < float(r["age"]) <= 30 and 0 < float(r["required"]) <= 4.5
                and y == (int(r["final"]) > float(r["line"]))
                and abs(y / p - 1 - float(r["pnl"])) < 1e-10):
            raise ValueError(r["game"])
    return rows

def compare(rows):
    pool = {r["game"]:r for r in baseline()}
    kept = []
    for row in rows:
        original = pool.pop(row["game"], None)
        if original is None or any(row.get(k) != v for k,v in original.items()):
            raise ValueError("New, duplicate or modified signal: " + row["game"])
        kept.append(original)
    def stats(items):
        wins = sum(int(float(r["win"])) for r in items)
        total = sum(float(r["pnl"]) for r in items)
        return len(items), wins, len(items)-wins, total
    n,w,l,p = stats(kept)
    _,rw,rl,rp = stats(pool.values())
    return dict(kept=n,wins=w,losses=l,removed_wins=rw,removed_losses=rl,
                proxy_usd=round(p,6),mean_usd=round(p/n,6) if n else None,
                delta_usd=round(-rp,6))

if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("subset",nargs="?",type=Path)
    path = args.parse_args().subset
    if path:
        with path.open(encoding="utf-8-sig",newline="") as f:
            print(compare(csv.DictReader(f)))
    else:
        print(compare(baseline()))
