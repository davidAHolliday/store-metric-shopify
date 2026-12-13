import json, os, re, subprocess

# Compile the hand-off + autonomous-completion plan
os.chdir('/home/hermes/projects/multistore-metrics')

CAN_DO_BROWSER = [
    "Fill listing form: intro/details/features/subtitle/search-terms (browser session at dev.shopify.com — authed via cookie profile)",
    "Upload icons + 3 screenshots + feature media (assets/ paths ready)",
    "Set emergency contact (dochollidaymedia@gmail.com / 956-926-9082)",
    "Select capabilities (Analytics/Reporting)",
    "Integrations field (Cloudflare; Google Sheets via CSV)",
    "Install requirements radio (doesn't require Online Store/POS)",
    "Contact info fields (review + submission emails)",
    "Privacy URL: <tunnel>/privacy (LIVE now)",
    "Trigger automated checks Run button",
    "Create Partner API client (Security → Partner API clients, Manage apps) → token → paste into .env (I wire it live)",
]
ROB_LATER = [
    "Named tunnel interactive Cloudflare login (VNC browser — needs your passkey session)",
    "Demo store recording (optional field)",
    "Video walkthrough (optional)",
    "Final 'Submit for review' click (his authorization by definition)",
    "Test-store Scale re-approval via hosted picker (aligns webhook-recorded entitlement)",
    "systemd service installer re-run (if not already done — check first)",
    "app store-review CLI self-check",
]

print("AUTONOMOUS (browser):", len(CAN_DO_BROWSER), "items")
for x in CAN_DO_BROWSER: print("  +", x)
print()
print("HANDOFF (Rob):", len(ROB_LATER), "items")
for x in ROB_LATER: print("  >", x)
