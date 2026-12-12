import subprocess, os
os.chdir('/home/hermes/projects/multistore-metrics')
CF = open('/tmp/mm_tunnel_host').read().strip()
url = f"https://{CF}/app/stores?shop=test-store-basic-ajkorlqy.myshopify.com&nocache={os.urandom(4).hex()}"
r = subprocess.run(['curl','-s','--max-time','20','-A','Mozilla/5.0 (Windows NT 10.0) Chrome/131','-o','/tmp/stores3.html','-w','%{http_code}',url],capture_output=True,text=True)
print('status:', r.stdout)
h = open('/tmp/stores3.html',encoding='utf8',errors='ignore').read()
import re
hrefs = re.findall(r'href="(/app\?[^"]+)"', h)
print('app hrefs:')
for x in set(hrefs): print(' ', x)
print('returned=1 present:', 'returned=1' in h)
