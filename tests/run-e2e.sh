#!/usr/bin/env bash
# مُشغّل E2E موحّد: يولّد fixtures ويُدرجها، يشغّل جميع سكربتات spec.py،
# ثم يحذف السجلات المدرَجة تلقائيًا (حتى عند الفشل).
#
# الاستخدام:
#   SUPABASE_URL=... SUPABASE_SERVICE_ROLE=... bash tests/run-e2e.sh
#   bash tests/run-e2e.sh tests/registration-card-count.spec.py   # سكربت محدّد
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STATE="$ROOT/tests/fixtures/.e2e-state.json"

cleanup() {
  echo ""
  echo "── Teardown fixtures ──"
  python3 "$ROOT/tests/e2e_fixtures.py" teardown --state "$STATE" || true
}
trap cleanup EXIT INT TERM

echo "── Setup fixtures ──"
python3 "$ROOT/tests/e2e_fixtures.py" setup --state "$STATE" || exit 1

if [ "$#" -gt 0 ]; then
  SPECS=("$@")
else
  mapfile -t SPECS < <(ls "$ROOT"/tests/*.spec.py)
fi

rc=0
for spec in "${SPECS[@]}"; do
  echo ""
  echo "── Running: $spec ──"
  if ! python3 "$spec"; then
    echo "❌ فشل: $spec"
    rc=1
  fi
done

exit $rc
