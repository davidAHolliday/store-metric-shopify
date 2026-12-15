# QA Automated Run — 2026-12-15 18:38 UTC

| Case | Status | Detail |
|---|---|---|
| G1 privacy page | PASS | code=200 |
| G2 terms page | PASS | code=200 |
| G4 404 sane | PASS | code=404 |
| G3 root responds/redirects | PASS | code=302 |
| B1 numbers render | PASS |  |
| B1b plan shown | PASS |  |
| B2 store context | PASS |  |
| B5 sync executed (M4.13) | PASS |  |
| E-widget config route | PASS | code=302 |
| F4 webhook receipts recent-7d | PASS | 250 receipts |
| F4b order facts present | PASS | 60 facts |
| D1 fleet stores in DB | PASS | 1 stores |
| C1 plan row synced (M4.13 proof) | PASS | plan=PRO |

## Manual items for Rob
- A1 fresh install OAuth consent
- C2 hosted-picker upgrade approval
- D2 connect-store org-join probe
- E2 widget preview in admin (needs admin session)
- F1/F2 live order + refund creation
- G5 cold incognito pass
