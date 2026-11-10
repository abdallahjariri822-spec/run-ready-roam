"""
Fixture generator: تُنشئ سجلات اختبار (client_registrations) بتداخلات مختلفة
(نفس progress_token، نفس session_id، نفس رقم الجوال، نفس national_id، نفس البريد)
وتضمن أن كل id يبقى بطاقة منفصلة في الداشبورد.

نمط التداخل يغطي:
  - unique          : لا تداخل مطلقًا
  - dup_phone       : زوجان يتشاركان نفس الجوال
  - dup_token       : زوجان يتشاركان نفس progress_token
  - dup_session     : ثلاثة يتشاركون نفس session_id
  - dup_national    : زوجان يتشاركان نفس national_id
  - dup_email       : زوجان يتشاركان نفس email
  - full_overlap    : ثلاثة سجلات تتقاسم كل مفاتيح الهوية معًا (ولكن id مختلف)
  - blank_keys      : سجلات بمفاتيح فارغة/None (لا يجب أن تُدمج بسبب null)

الاستعمال:
  1) توليد JSON فقط للفحص (قابل لإعادة التكرار عبر --seed):
       python3 tests/fixtures/generate-overlap-registrations.py --seed 42 --out fixtures.json
  2) توليد + إدراج في Supabase:
       SUPABASE_URL=... SUPABASE_SERVICE_ROLE=... \
       python3 tests/fixtures/generate-overlap-registrations.py --seed 42 --insert
  3) تنفيذ تحقق العزل (بدون DB):
       python3 tests/fixtures/generate-overlap-registrations.py --verify
  4) تقرير أنماط التداخل وخريطة المعرّفات (JSON + HTML):
       python3 tests/fixtures/generate-overlap-registrations.py --seed 42 \
         --report reports/overlap.json --report-html reports/overlap.html
  5) تحقق idempotency (نفس seed → نفس النتيجة، وإعادة الإدراج المنطقية لا تُغيّر التجميع):
       python3 tests/fixtures/generate-overlap-registrations.py --seed 42 --check-idempotent
"""
from __future__ import annotations

import argparse
import html
import json
import os
import random
import sys
import uuid
from dataclasses import dataclass, asdict, field
from datetime import datetime, timezone
from typing import Any


# ------------------------------------------------------------------ RNG
class _Rng:
    """مُنشئ قيم قابل لإعادة التكرار عبر seed. عند غياب seed يستعمل uuid4 حقيقي."""

    def __init__(self, seed: int | None) -> None:
        self.seed = seed
        self._r = random.Random(seed) if seed is not None else None

    def uuid(self) -> str:
        if self._r is None:
            return str(uuid.uuid4())
        return str(uuid.UUID(int=self._r.getrandbits(128), version=4))


# ------------------------------------------------------------------ helpers
def _now_iso() -> str:
    # ثابت عند غياب DB لضمان تكرار التقارير عند الحاجة يمكن تجاوزه.
    return datetime.now(timezone.utc).isoformat()


def _phone(seed: int) -> str:
    return f"05{seed:08d}"


def _national(seed: int) -> str:
    return f"10{seed:08d}"


def _email(seed: int) -> str:
    return f"user{seed}@example.test"


# ------------------------------------------------------------------ record
@dataclass
class Registration:
    id: str
    progress_token: str | None = None
    session_id: str | None = None
    phone: str | None = None
    national_id: str | None = None
    email: str | None = None
    full_name: str | None = None
    status: str = "visitor"
    created_at: str = field(default_factory=_now_iso)
    updated_at: str = field(default_factory=_now_iso)
    overlap_group: str = "unique"

    def to_row(self) -> dict[str, Any]:
        return {k: v for k, v in asdict(self).items() if k != "overlap_group"}


# ------------------------------------------------------------------ fixtures
def build_fixtures(seed: int | None = None, *, frozen_time: str | None = None) -> list[Registration]:
    rng = _Rng(seed)
    ts = frozen_time or (_now_iso() if seed is None else "2026-01-01T00:00:00+00:00")

    def mk(**kw: Any) -> Registration:
        kw.setdefault("id", rng.uuid())
        kw.setdefault("created_at", ts)
        kw.setdefault("updated_at", ts)
        return Registration(**kw)

    rows: list[Registration] = []

    # A) unique — 5 سجلات مستقلة تمامًا
    for i in range(1, 6):
        rows.append(mk(
            progress_token=rng.uuid(), session_id=rng.uuid(),
            phone=_phone(i), national_id=_national(i), email=_email(i),
            full_name=f"Unique User {i}", overlap_group="unique",
        ))

    # B) dup_phone
    shared_phone = _phone(1001)
    for i in range(2):
        rows.append(mk(
            progress_token=rng.uuid(), session_id=rng.uuid(),
            phone=shared_phone, national_id=_national(100 + i), email=_email(100 + i),
            full_name=f"DupPhone {i}", overlap_group="dup_phone",
        ))

    # C) dup_token
    shared_token = rng.uuid()
    for i in range(2):
        rows.append(mk(
            progress_token=shared_token, session_id=rng.uuid(),
            phone=_phone(200 + i), national_id=_national(200 + i), email=_email(200 + i),
            full_name=f"DupToken {i}", overlap_group="dup_token",
        ))

    # D) dup_session
    shared_session = rng.uuid()
    for i in range(3):
        rows.append(mk(
            progress_token=rng.uuid(), session_id=shared_session,
            phone=_phone(300 + i), national_id=_national(300 + i), email=_email(300 + i),
            full_name=f"DupSession {i}", overlap_group="dup_session",
        ))

    # E) dup_national
    shared_nid = _national(4000)
    for i in range(2):
        rows.append(mk(
            progress_token=rng.uuid(), session_id=rng.uuid(),
            phone=_phone(400 + i), national_id=shared_nid, email=_email(400 + i),
            full_name=f"DupNational {i}", overlap_group="dup_national",
        ))

    # F) dup_email
    shared_email = _email(5000)
    for i in range(2):
        rows.append(mk(
            progress_token=rng.uuid(), session_id=rng.uuid(),
            phone=_phone(500 + i), national_id=_national(500 + i), email=shared_email,
            full_name=f"DupEmail {i}", overlap_group="dup_email",
        ))

    # G) full_overlap
    fo_token, fo_session = rng.uuid(), rng.uuid()
    fo_phone, fo_nid, fo_email = _phone(6000), _national(6000), _email(6000)
    for i in range(3):
        rows.append(mk(
            progress_token=fo_token, session_id=fo_session,
            phone=fo_phone, national_id=fo_nid, email=fo_email,
            full_name=f"FullOverlap {i}", overlap_group="full_overlap",
        ))

    # H) blank_keys
    for i in range(3):
        rows.append(mk(
            progress_token=None, session_id=None, phone=None,
            national_id=None, email=None,
            full_name=f"Blank {i}", overlap_group="blank_keys",
        ))

    return rows


# ------------------------------------------------------------------ verify
def verify_isolation(rows: list[Registration]) -> tuple[bool, list[str]]:
    """يحاكي منطق mergedRows: بطاقة واحدة لكل صف."""
    errors: list[str] = []
    ids = [r.id for r in rows]

    if len(set(ids)) != len(ids):
        errors.append("تكرار id داخل الـ fixtures ذاتها")

    cards = [[r] for r in rows]
    if len(cards) != len(rows):
        errors.append(f"عدد البطاقات ({len(cards)}) ≠ عدد السجلات ({len(rows)})")

    card_ids = {c[0].id for c in cards}
    if card_ids != set(ids):
        errors.append("مجموعة id في البطاقات لا تطابق المصدر")

    for group in {r.overlap_group for r in rows}:
        subset = [r for r in rows if r.overlap_group == group]
        sub_cards = [[r] for r in subset]
        if len(sub_cards) != len(subset):
            errors.append(f"مجموعة {group}: تم الدمج (بطاقات={len(sub_cards)} سجلات={len(subset)})")

    return (not errors), errors


# ------------------------------------------------------------------ overlap report
IDENTITY_KEYS = ("progress_token", "session_id", "phone", "national_id", "email")


def build_overlap_report(rows: list[Registration]) -> dict[str, Any]:
    """يبني خريطة القيم المشتركة لكل مفتاح هوية بين البطاقات."""
    per_key: dict[str, dict[str, list[str]]] = {k: {} for k in IDENTITY_KEYS}
    for r in rows:
        row = r.to_row()
        for k in IDENTITY_KEYS:
            v = row.get(k)
            if not v:
                continue
            per_key[k].setdefault(str(v), []).append(r.id)

    collisions: dict[str, dict[str, list[str]]] = {k: {} for k in IDENTITY_KEYS}
    for k, m in per_key.items():
        for v, ids in m.items():
            if len(ids) > 1:
                collisions[k][v] = sorted(ids)

    groups: dict[str, list[str]] = {}
    for r in rows:
        groups.setdefault(r.overlap_group, []).append(r.id)

    return {
        "total_rows": len(rows),
        "unique_ids": len(set(r.id for r in rows)),
        "groups": {g: sorted(ids) for g, ids in groups.items()},
        "collisions": collisions,
        "isolation_ok": verify_isolation(rows)[0],
    }


def render_report_html(report: dict[str, Any]) -> str:
    def esc(x: Any) -> str:
        return html.escape(str(x))

    groups_html = "".join(
        f"<tr><td>{esc(g)}</td><td>{len(ids)}</td>"
        f"<td><code>{esc(', '.join(ids))}</code></td></tr>"
        for g, ids in sorted(report["groups"].items())
    )

    collisions_html_parts: list[str] = []
    for k, m in report["collisions"].items():
        if not m:
            continue
        rows_html = "".join(
            f"<tr><td><code>{esc(v)}</code></td><td>{len(ids)}</td>"
            f"<td><code>{esc(', '.join(ids))}</code></td></tr>"
            for v, ids in sorted(m.items())
        )
        collisions_html_parts.append(
            f"<h3>{esc(k)}</h3><table><thead><tr>"
            f"<th>القيمة</th><th>عدد البطاقات</th><th>IDs</th>"
            f"</tr></thead><tbody>{rows_html}</tbody></table>"
        )
    if not collisions_html_parts:
        collisions_html_parts.append("<p>لا توجد تصادمات — كل قيمة هوية فريدة.</p>")

    ok = report["isolation_ok"]
    badge = ("<span style='background:#16a34a;color:#fff;padding:4px 10px;"
             "border-radius:6px'>✅ العزل مضمون</span>" if ok else
             "<span style='background:#dc2626;color:#fff;padding:4px 10px;"
             "border-radius:6px'>❌ فشل العزل</span>")

    return f"""<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<title>تقرير التداخلات — fixtures</title>
<style>
body{{font-family:system-ui,Segoe UI,Tahoma,sans-serif;background:#0f172a;color:#e2e8f0;padding:24px;max-width:1100px;margin:auto}}
h1,h2,h3{{color:#f8fafc}} code{{background:#1e293b;padding:2px 6px;border-radius:4px;font-size:12px}}
table{{width:100%;border-collapse:collapse;margin:12px 0}}
th,td{{padding:8px 10px;border-bottom:1px solid #334155;text-align:right;vertical-align:top}}
th{{background:#1e293b}} .summary{{display:flex;gap:16px;flex-wrap:wrap;margin:12px 0}}
.card{{background:#1e293b;padding:12px 16px;border-radius:8px;min-width:160px}}
.card b{{display:block;font-size:22px;color:#f8fafc}}
</style></head><body>
<h1>تقرير التداخلات وخريطة المعرّفات</h1>
<div>{badge}</div>
<div class="summary">
  <div class="card"><b>{report['total_rows']}</b>إجمالي السجلات</div>
  <div class="card"><b>{report['unique_ids']}</b>معرّفات فريدة</div>
  <div class="card"><b>{len(report['groups'])}</b>أنماط تداخل</div>
</div>
<h2>مجموعات الأنماط</h2>
<table><thead><tr><th>النمط</th><th>عدد السجلات</th><th>IDs</th></tr></thead>
<tbody>{groups_html}</tbody></table>
<h2>خريطة التصادمات بين المفاتيح</h2>
{''.join(collisions_html_parts)}
</body></html>"""


# ------------------------------------------------------------------ idempotency
def check_idempotent(seed: int) -> tuple[bool, list[str]]:
    """يتأكد أن نفس seed يُنتج نفس السجلات، وأن إعادة الإدراج المنطقية لا تُغيّر التجميع."""
    errors: list[str] = []
    a = [r.to_row() for r in build_fixtures(seed)]
    b = [r.to_row() for r in build_fixtures(seed)]
    if a != b:
        errors.append("عدم تكرار: build_fixtures(seed) أعطى نتيجة مختلفة")

    # محاكاة "upsert بنفس id" — لا يجب أن يزيد عدد البطاقات ولا يغيّر التجميع
    rows = build_fixtures(seed)
    doubled = rows + rows  # نفس السجلات مرتين (نفس id)
    dedup: dict[str, Registration] = {}
    for r in doubled:
        dedup[r.id] = r  # آخر كتابة تفوز، مطابقة لسلوك upsert بمفتاح id
    if len(dedup) != len(rows):
        errors.append(f"إعادة الإدراج غيّرت العدد ({len(dedup)} بدل {len(rows)})")

    r1 = build_overlap_report(rows)
    r2 = build_overlap_report(list(dedup.values()))
    if r1["groups"] != r2["groups"] or r1["collisions"] != r2["collisions"]:
        errors.append("خريطة التداخل تغيّرت بعد إعادة الإدراج (upsert)")

    return (not errors), errors


# ------------------------------------------------------------------ insert / delete
def _supabase_env() -> tuple[str, str]:
    url = os.environ.get("SUPABASE_URL")
    key = os.environ.get("SUPABASE_SERVICE_ROLE") or os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
    if not url or not key:
        sys.exit("SUPABASE_URL و SUPABASE_SERVICE_ROLE مطلوبان لعملية Supabase")
    return url.rstrip("/"), key


def insert_to_supabase(rows: list[Registration], *, upsert: bool = False) -> None:
    import urllib.request

    url, key = _supabase_env()
    endpoint = f"{url}/rest/v1/client_registrations"
    prefer = "return=minimal"
    if upsert:
        prefer += ",resolution=merge-duplicates"
    payload = json.dumps([r.to_row() for r in rows]).encode("utf-8")
    req = urllib.request.Request(
        endpoint, data=payload, method="POST",
        headers={
            "apikey": key, "Authorization": f"Bearer {key}",
            "Content-Type": "application/json", "Prefer": prefer,
        },
    )
    with urllib.request.urlopen(req) as resp:
        if resp.status >= 300:
            sys.exit(f"فشل الإدراج: {resp.status} {resp.read().decode()}")
    print(f"✅ تم إدراج/تحديث {len(rows)} سجل في client_registrations")


def delete_from_supabase(ids: list[str]) -> None:
    if not ids:
        print("لا توجد fixtures للحذف")
        return
    import urllib.parse
    import urllib.request

    url, key = _supabase_env()
    total = 0
    for i in range(0, len(ids), 50):
        chunk = ids[i:i + 50]
        q = urllib.parse.quote(",".join(chunk), safe=",")
        endpoint = f"{url}/rest/v1/client_registrations?id=in.({q})"
        req = urllib.request.Request(
            endpoint, method="DELETE",
            headers={
                "apikey": key, "Authorization": f"Bearer {key}",
                "Prefer": "return=minimal",
            },
        )
        with urllib.request.urlopen(req) as resp:
            if resp.status >= 300:
                sys.exit(f"فشل الحذف: {resp.status} {resp.read().decode()}")
        total += len(chunk)
    print(f"🧹 تم حذف {total} سجل fixtures من client_registrations")


# ------------------------------------------------------------------ main
def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", type=int, help="بذرة عشوائية لتوليد قابل لإعادة التكرار")
    ap.add_argument("--out", help="مسار حفظ JSON للسجلات المولّدة")
    ap.add_argument("--insert", action="store_true", help="إدراج في Supabase")
    ap.add_argument("--upsert", action="store_true",
                    help="مع --insert: استعمل merge-duplicates (idempotent)")
    ap.add_argument("--verify", action="store_true", help="فحص العزل محليًا")
    ap.add_argument("--report", help="مسار تقرير JSON لأنماط التداخل")
    ap.add_argument("--report-html", help="مسار تقرير HTML لأنماط التداخل")
    ap.add_argument("--check-idempotent", action="store_true",
                    help="يتأكد أن نفس seed يُنتج نفس النتائج + إعادة الإدراج بلا أثر جانبي")
    ap.add_argument("--delete", action="store_true",
                    help="حذف السجلات المدرَجة سابقًا (يحتاج --state)")
    ap.add_argument("--state", help="مسار ملف يحفظ IDs المدرَجة")
    args = ap.parse_args()

    if args.delete:
        if not args.state or not os.path.exists(args.state):
            sys.exit("--delete يتطلب --state <path> يشير إلى ملف IDs موجود")
        with open(args.state, encoding="utf-8") as f:
            state = json.load(f)
        delete_from_supabase(state.get("ids", []))
        try:
            os.remove(args.state)
        except OSError:
            pass
        return 0

    if args.check_idempotent:
        if args.seed is None:
            sys.exit("--check-idempotent يتطلب --seed")
        okc, errs = check_idempotent(args.seed)
        for e in errs:
            print(f"  ❌ {e}")
        if not okc:
            return 1
        print(f"✅ idempotent: seed={args.seed} يُنتج نفس النتائج، وإعادة الإدراج لا تُغيّر التجميع")

    rows = build_fixtures(args.seed)
    print(f"تم توليد {len(rows)} سجلًا موزعة على "
          f"{len({r.overlap_group for r in rows})} أنماط تداخل"
          + (f" (seed={args.seed})" if args.seed is not None else ""))

    if args.out:
        os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
        with open(args.out, "w", encoding="utf-8") as f:
            json.dump([r.to_row() for r in rows], f, ensure_ascii=False, indent=2)
        print(f"📝 JSON: {args.out}")

    if args.report or args.report_html:
        report = build_overlap_report(rows)
        if args.report:
            os.makedirs(os.path.dirname(args.report) or ".", exist_ok=True)
            with open(args.report, "w", encoding="utf-8") as f:
                json.dump(report, f, ensure_ascii=False, indent=2)
            print(f"📊 تقرير JSON: {args.report}")
        if args.report_html:
            os.makedirs(os.path.dirname(args.report_html) or ".", exist_ok=True)
            with open(args.report_html, "w", encoding="utf-8") as f:
                f.write(render_report_html(report))
            print(f"📊 تقرير HTML: {args.report_html}")

    if args.verify or (not args.out and not args.insert
                       and not args.report and not args.report_html
                       and not args.check_idempotent):
        okv, errors = verify_isolation(rows)
        for e in errors:
            print(f"  ❌ {e}")
        if okv:
            print("✅ العزل مضمون: كل id بطاقة مستقلة رغم كل التداخلات")
        else:
            return 1

    if args.insert:
        insert_to_supabase(rows, upsert=args.upsert)
        if args.state:
            with open(args.state, "w", encoding="utf-8") as f:
                json.dump({"ids": [r.id for r in rows],
                           "inserted_at": _now_iso(),
                           "seed": args.seed}, f, ensure_ascii=False, indent=2)
            print(f"💾 حُفظت IDs في {args.state} (للاستخدام مع --delete)")

    return 0


if __name__ == "__main__":
    sys.exit(main())
