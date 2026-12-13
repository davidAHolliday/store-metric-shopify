import subprocess, os, re
os.chdir('/home/hermes/projects/multistore-metrics')
CF = open('/tmp/mm_tunnel_host').read().strip()
r = subprocess.run(['curl','-s','--max-time','25','-A','Mozilla/5.0 (Windows NT 10.0) Chrome/131',
    '-o','/tmp/x.html','-w','%{http_code}',
    f'https://{CF}/app?shop=research-engine.myshopify.com'],capture_output=True,text=True)
print('status:', r.stdout)
h = open('/tmp/x.html',encoding='utf8',errors='ignore').read()
for pat in ['Sync paused for this store','access token expired','Part of the sync']:
    print(f'"{pat}":', pat in h)
