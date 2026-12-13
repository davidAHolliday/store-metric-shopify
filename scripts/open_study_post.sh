import json, subprocess

# Drive the VNC chrome (CDP :9222) to open the Reddit study post
SCRIPT = """
const url = 'https://www.reddit.com/r/SurveyExchange/comments/1yjk9xk/academic_research_study_on_mens_emotions_and/';
(async () => {
  const tabs = await chrome.tabs ? null : null;
})();
"""
# Simplest reliable route: use xdotool on display :99 to open a new tab in the headed browser
cmds = [
    'DISPLAY=:99 xdotool key --clearmodifiers ctrl+t',
    'DISPLAY=:99 xdotool type --delay 20 "https://www.reddit.com/r/SurveyExchange/comments/1yjk9xk/academic_research_study_on_mens_emotions_and/"',
    'DISPLAY=:99 xdotool key Return',
]
for c in cmds:
    r = subprocess.run(['bash','-c',c],capture_output=True,text=True)
    print(c[:50], '→ rc', r.returncode, r.stderr[:80] if r.stderr else '')
