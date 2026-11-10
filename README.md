# mafia911 Admin Dashboard

Internal Lovable project. This README documents the layout test suite and how
to safely maintain visual-regression baselines.

## Card layout tests

Three Playwright suites protect the card renderers in
`src/components/CardsCodesTimeline.tsx` and `src/components/CardHistory.tsx`:

| Spec | Purpose |
| --- | --- |
| `tests/card-corner-position.spec.py` | Expiry/CVV corner placement + header no-wrap + **visual regression** across 7 viewports × RTL/LTR. |
| `tests/card-debug-toggle.spec.py` | Accessibility of the Debug toggle (aria-pressed, focus ring, keyboard shortcut) and that it flips layout markers. |
| `tests/card-number-lengths.spec.py` | Guarantees Expiry/CVV stay under the card number for short (13), standard (15/16) and long (19) card numbers, with spaces or dashes. |

Run any one directly:

```bash
python3 tests/card-corner-position.spec.py
```

The **PR Guards + Playwright** GitHub Actions workflow
(`.github/workflows/playwright.yml`) runs all three on every pull request and
uploads screenshots + any diffs as the `playwright-card-layout-*` artifact.

## Visual regression baselines

Baselines live under `tests/__snapshots__/card-corners/` (one PNG per
`viewport × direction`). The corner test compares each new run byte-diff
against its baseline and tolerates <2% drift.

### When to update baselines

Update baselines **only** when the layout change is intentional and reviewed:

- You changed a card style token, spacing, radius, gradient, or typography.
- You renamed / restructured the card DOM.
- Font rendering shifted (rare — usually a browser upgrade in CI).

Do **not** update baselines to silence a failure whose cause you have not
identified. Failing pixels are usually telling you something regressed.

### How to update baselines safely

1. Run the corner suite locally and inspect diffs:

   ```bash
   python3 tests/card-corner-position.spec.py
   ```

   Failing screenshots land in `tmp/browser/card-corners/`; compare them
   side-by-side with `tests/__snapshots__/card-corners/`.

2. If (and only if) every diff is an intended visual change, delete the
   affected baseline(s) and re-run — the spec regenerates a fresh baseline
   on first run:

   ```bash
   rm tests/__snapshots__/card-corners/card_375_rtl.png
   python3 tests/card-corner-position.spec.py   # writes new baseline
   ```

3. Commit the new baseline PNG(s) in the same PR as the layout change, with
   a short note in the PR description explaining what changed visually.

4. Never wildcard-delete the entire baseline directory to "reset" it — that
   throws away regression coverage for viewports you did not intend to
   change. Delete only the files whose diff you have inspected and accepted.
