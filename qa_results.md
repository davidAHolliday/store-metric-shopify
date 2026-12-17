# QA Automated Run — 2026-12-16 02:28 UTC

| Case | Status | Detail |
|---|---|---|
| G1 privacy page | PASS | code=200 |
| G2 terms page | PASS | code=200 |
| G4 404 sane | PASS | code=404 |
| G3 root responds/redirects | PASS | code=302 |
| B1 numbers render | FAIL | Your connection needs to be verified before you can proceed |
| B1b plan shown | FAIL | Your connection needs to be verified before you can proceed |
| B2 store context | FAIL | Your connection needs to be verified before you can proceed |
| B5 sync executed (M4.13) | FAIL | Your connection needs to be verified before you can proceed |
| E-widget config route | PASS | code=302 |
| F4 webhook receipts recent-7d | PASS | 257 receipts |
| F4b order facts present | PASS | 62 facts |
| D1 fleet stores in DB | PASS | 3 stores |
| C1 plan row synced (M4.13 proof) | PASS | plan=SCALE |

## Manual items for Rob
- A1 fresh install OAuth consent
- C2 hosted-picker upgrade approval
- D2 connect-store org-join probe
- E2 widget preview in admin (needs admin session)
- F1/F2 live order + refund creation
- G5 cold incognito pass
