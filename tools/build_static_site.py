from __future__ import annotations

import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data"
DOCS_DATA = ROOT / "docs" / "data"
DOCS_DATA.mkdir(parents=True, exist_ok=True)


def read_csv(name: str) -> list[dict[str, str]]:
    path = DATA_DIR / name
    if not path.exists():
        return []
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def read_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return default


# Tournament ticket sales may open before the club qualifies for the fixture.
# This dated supplement is not a confirmed FC Tokyo match. Disable when no
# longer relevant (e.g. elimination), or update if JFA changes the sale date.
EMPEROR_FINAL_SALE_ENABLED = True
EMPEROR_FINAL_DATE = "2027-01-01"
EMPEROR_FINAL_SALE = "2026-12-13T13:00:00+09:00"
EMPEROR_FINAL_URL = "https://www.jfa.jp/match/emperorscup_2026/ticket.html"


def add_emperor_final_sale(matches):
    rows = [dict(row) for row in matches]
    if not EMPEROR_FINAL_SALE_ENABLED:
        return rows
    existing = next((row for row in rows
                     if "天皇杯" in (row.get("competition_group") or "")
                     and (row.get("sort_date") or row.get("kickoff") or "")[:10] == EMPEROR_FINAL_DATE), None)
    if existing is None:
        existing = {
            "match_key": "2026/27|天皇杯|決勝|supporter-sale",
            "season": "2026/27", "competition_group": "天皇杯",
            "competition_name": "天皇杯", "round_name": "決勝",
            "kickoff": "", "date_text": "2027/01/01(金祝) 13:45（大会予定）",
            "sort_date": "2027-01-01T13:45:00+09:00", "side": "TBD",
            "home": "", "away": "", "opponent": "対戦相手未定",
            "stadium": "MUFG国立", "match_url": EMPEROR_FINAL_URL,
            "socio_at": "", "membership_at": "", "last_checked": "",
            "participation_pending": True,
        }
        rows.append(existing)
    existing.update({
        "general_at": EMPEROR_FINAL_SALE,
        "ticket_source_url": EMPEROR_FINAL_URL,
        "ticket_source_name": "JFA 天皇杯チケット情報",
        "sale_kind": "supporter_final",
        "sale_planned": True,
        "ticket_note": "ゴール裏1・2層の一般先着販売（予定）。FC東京の決勝進出を保証する情報ではありません。販売概要はJFA公式で確認してください。",
    })
    return sorted(rows, key=lambda row: row.get("sort_date") or "9999")


def main():
    payload = {
        "matches": add_emperor_final_sale(read_csv("matches.csv")),
        "news": read_csv("ticket_news.csv"),
        "metadata": read_json(DATA_DIR / "metadata.json", {}),
        "team": read_json(ROOT / "teams" / "fctokyo.json", {}),
    }
    (DOCS_DATA / "ticket-data.json").write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8",
    )
    print(f"Built {DOCS_DATA / 'ticket-data.json'}")
    print(f"Matches: {len(payload['matches'])}")
    print(f"News: {len(payload['news'])}")


if __name__ == "__main__":
    main()
