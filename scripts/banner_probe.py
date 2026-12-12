import subprocess, os
os.chdir('/home/hermes/projects/multistore-metrics')
CF = open('/tmp/mm_tunnel_host').read().strip()
r = subprocess.run(['curl','-s','--max-time','20',
    f'https://{CF}/app?shop=research-engine.myshopify.com',
    '-A','Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131',
    '-o','/tmp/app_now.html','-w','%{http_code} %{size_download}'],
    capture_output=True,text=True)
print('fetch:',r.stdout)
h=open('/tmp/app_now.html',encoding='utf8',errors='ignore').read()
import re
m=re.findall(r'Sync trouble[^"\\]{0,200}|Part of the sync[^"\\]{0,80}',h)
print('banner instances:',len(m))
for x in m[:3]: print('-',x[:200])
print('contains orders/update:', 'orders/update' in h, '| orders/updated:', 'orders/updated' in h)
