import urllib.request, urllib.parse, json

url = "https://www.reddit.com/r/SurveyExchange/comments/1yjk9xk/academic_research_study_on_mens_emotions_and/"
enc = urllib.parse.quote(url, safe='')

try:
    r = urllib.request.urlopen(f'http://localhost:9222/json/new?{enc}', timeout=8)
    print('opened:', json.loads(r.read()).get('url', '?')[:80])
except Exception as e:
    print('GET-new failed:', e, '→ trying PUT')
    try:
        req = urllib.request.Request(f'http://localhost:9222/json/new?{enc}', method='PUT')
        print('opened:', json.loads(urllib.request.urlopen(req, timeout=8).read()).get('url', '?')[:80])
    except Exception as e2:
        print('PUT failed too:', e2)
