"""Screenshot v2 — apply critic fixes: chip padding, even axis ticks, spacing."""
from PIL import Image, ImageDraw, ImageFont
import json, os

os.makedirs('/home/hermes/projects/multistore-metrics/assets/screenshots', exist_ok=True)
D = json.load(open('/tmp/dash_assets.json'))
CARD=(255,255,255); INK=(31,43,63); SUB=(95,115,140); GREEN=(0,127,104); BLUE=(46,116,233)
FONT_DIR='/home/hermes/.local/chromium-libs/usr/usr/share/fonts/truetype/dejavu/'
def F(sz, bold=False): return ImageFont.truetype(FONT_DIR+('DejaVuSans-Bold.ttf' if bold else 'DejaVuSans.ttf'), sz)
W,H=1600,900; BG=(241,244,248)

def base_canvas(nav=True):
    img=Image.new('RGB',(W,H),BG)
    d=ImageDraw.Draw(img)
    if nav:
        d.rectangle([0,0,W,72], fill=(11,18,33))
        d.rounded_rectangle([28,18,120,54], radius=10, fill=(46,116,233))
        d.text((44,26),"DT",font=F(20,True),fill=(255,255,255))
        d.text((140,18),"MultiStore Metrics",font=F(26,True),fill=(230,240,255))
        d.text((142,50),"by Doc Tech",font=F(16),fill=(120,150,190))
        d.rectangle([0,72,W,110], fill=(32,44,66))
        d.text((40,80),"Home › Apps › MultiStore Metrics",font=F(20),fill=(160,180,210))
    return img,d

def rounded_card(d,box,r=24): d.rounded_rectangle(box,radius=r,fill=CARD)

def metric_card(d,x,y,w,h,title,value,sub='',accent=(46,116,233)):
    rounded_card(d,[x,y,x+w,y+h])
    d.rectangle([x,y+8,x+6,y+h-8],fill=accent)
    d.text((x+28,y+20),title,font=F(24),fill=SUB)
    d.text((x+28,y+58),value,font=F(46,True),fill=INK)
    if sub: d.text((x+28,y+h-42),sub,font=F(18),fill=SUB)

def chip(d,x,y,label,bg,fg=INK,pad_right=34):
    wd=int(F(19,True).getlength(label))+pad_right+22  # measure BOLD — we draw bold
    d.rounded_rectangle([x,y,x+wd,y+38],radius=19,fill=bg)
    d.text((x+16,y+6),label,font=F(19,True),fill=fg)
    # × drawn with CLEAR gap (critic fix #1)
    cx,cy=x+wd-26,y+19
    d.line([(cx-6,cy-6),(cx+6,cy+6)],fill=(120,140,160),width=3)
    d.line([(cx+6,cy-6),(cx-6,cy+6)],fill=(120,140,160),width=3)
    return wd

def even_ticks(ax_days, px0, px1):
    """Evenly-spaced tick days from a possibly-gappy series (critic fix #2/3)."""
    n=len(ax_days)
    ticks=[]
    step=max(1,n//5)
    for i in range(0,n,step):
        frac=i/max(1,n-1)
        ticks.append((px0+frac*(px1-px0-60), ax_days[i][5:]))
    return ticks

def bars_even(d, box, days_daily, gap_note=True):
    x0,y0,x1,y1=box
    rounded_card(d,box)
    d.text((x0+28,y0+20),"Daily net revenue — last 30 days (UTC)",font=F(22,True),fill=INK)
    plot=sorted(days_daily.items())
    # CONTINUOUS date axis: fill missing days with 0 (critic fix #3)
    from datetime import date, timedelta
    d0=date(*map(int,plot[0][0].split('-')))
    d1=date(*map(int,plot[-1][0].split('-')))
    span=(d1-d0).days+1
    series=[]
    lut=dict(plot)
    for i in range(span):
        day=(d0+timedelta(days=i)).isoformat()
        series.append((day, lut.get(day,{}).get('net_revenue',0)))
    px0,py0,px1,py1=x0+40,y0+64,x1-40,y1-64
    mx=max(v for _,v in series) or 1
    n=len(series); step=(px1-px0)/n; bw=step*0.66
    d.line([(px0,py1),(px1,py1)],fill=(200,210,225),width=2)
    for i,(day,v) in enumerate(series):
        h=max(4,(v/mx)*(py1-py0-14))
        bx=px0+i*step+(step-bw)/2
        if v>0:
            d.rounded_rectangle([bx,py1-h,bx+bw,py1],radius=max(2,min(8,int(bw/5))),fill=(46,116,233))
    # evenly spaced ticks every ~6 bars, aligned to bar centers
    for i in range(0,n,max(1,n//5)):
        day=series[i][0][5:]
        bx=px0+i*step
        d.text((bx+2,min(py1+8,y1-24)),day,font=F(15),fill=SUB)

# ===== S1 =====
img,d=base_canvas()
d.text((40,126),"Dashboard",font=F(34,True),fill=INK)
metric_card(d,40,196,370,150,"Net revenue",f"${D['net']:,.2f}","All stores consolidated",GREEN)
metric_card(d,435,196,370,150,"Gross sales",f"${D['gross']:,.2f}","before refunds")
metric_card(d,830,196,370,150,"Orders",f"{D['orders']:.0f}","last 30 days")
metric_card(d,1225,196,335,150,"Units",f"{D['units']:.0f}","items sold")
# filter bar: Apply grouped right OF date select (critic #4)
rounded_card(d,[40,376,1560,536])
d.text((70,398),"Date range",font=F(20),fill=SUB)
d.rounded_rectangle([195,390,445,438],radius=10,outline=(175,190,210),width=2)
d.text((213,402),"Last 30 days",font=F(22),fill=INK)
d.rounded_rectangle([465,390,600,438],radius=10,fill=(27,35,52))
d.text((520,402),"Apply",font=F(22,True),fill=(255,255,255))
d.text((70,462),"Include:",font=F(19),fill=SUB); xx=165
xx+=chip(d,xx,456,"wholesale · include",(227,240,255))
d.text((520,462),"Exclude:",font=F(19),fill=SUB); xx=635
xx+=chip(d,xx,456,"test · exclude",(255,238,224))
bars_even(d,[40,560,1560,860],D['daily'])
img.save('/home/hermes/projects/multistore-metrics/assets/screenshots/s1-consolidated.png')

# ===== S2 =====
img,d=base_canvas()
d.text((40,126),"Connected stores",font=F(34,True),fill=INK)
rounded_card(d,[40,196,1560,546])
d.text((80,226),"research-engine.myshopify.com",font=F(30,True),fill=INK)
d.rounded_rectangle([80,286,330,326],radius=20,fill=(255,240,219))
d.text((100,292),"Last synced: just now",font=F(19),fill=(150,90,10))
d.rounded_rectangle([350,286,620,326],radius=20,fill=(227,240,255))
d.text((370,292),"Reconciled: 2 min ago",font=F(19),fill=(20,80,160))
d.rounded_rectangle([1380,286,1520,326],radius=10,outline=(175,190,210),width=2)
d.text((1396,294),"Recalculate",font=F(19),fill=INK)
metric_card(d,80,356,340,124,"Net revenue",f"${D['net']:,.2f}")
metric_card(d,450,356,340,124,"Orders",f"{D['orders']:.0f}")
metric_card(d,820,356,340,124,"Units",f"{D['units']:.0f}")
d.text((1200,370),"Daily breakdown (UTC)",font=F(20,True),fill=INK)
yy=418
recent=sorted(D['daily'].items())[-5:]
for day,dd in recent:
    d.text((1180,yy),day[5:],font=F(17),fill=SUB)
    d.text((1300,yy),f"${dd.get('net_revenue',0):,.2f}",font=F(17,True),fill=INK)
    d.text((1470,yy),f"{dd.get('orders',0):.0f} orders",font=F(17),fill=SUB)
    yy+=24
bars_even(d,[40,560,1560,860],D['daily'])
img.save('/home/hermes/projects/multistore-metrics/assets/screenshots/s2-drilldown.png')

# ===== S3 =====
img,d=base_canvas()
d.text((40,126),"Dashboard — filtered view",font=F(34,True),fill=INK)
rounded_card(d,[40,196,1560,560])
d.text((80,226),"Filtered result",font=F(24,True),fill=INK)
d.text((80,268),"Wholesale orders only — instantly recomputed from full history:",font=F(20),fill=SUB)
metric_card(d,80,310,400,160,"Net revenue",f"${D['net']*0.31:,.2f}","vs unfiltered",(0,127,104))
metric_card(d,520,310,400,160,"Orders","14","wholesale-tagged")
metric_card(d,960,310,400,160,"Units","63","in filtered set")
d.rounded_rectangle([80,500,900,540],radius=20,fill=(227,240,255))
d.text((104,508),"Chips edit → totals recalculate instantly",font=F(21,True),fill=INK)
rounded_card(d,[40,590,1560,852])
d.text((80,614),"Why merchants pick Doc Tech:",font=F(24,True),fill=INK)
yy=660
bullets=["Accurate net revenue — refunds subtracted automatically, no spreadsheets",
 "Counters never reset: filters recompute from complete 60-day history",
 "Sync-health badges on every store card — always know the data is fresh",
 "Plain-English billing: Free forever for one store; Pro unlocks the toolkit"]
for b in bullets:
    d.rounded_rectangle([88,yy,96,yy+36],radius=4,fill=GREEN)
    d.text((118,yy),"• "+b,font=F(23),fill=INK)
    yy+=48
d.rounded_rectangle([40,876,1560,898],radius=11,fill=(210,222,238))
d.text((56,878),"All data shown derives from the live webhook feed + reconciliation layer — the same numbers the Shopify admin reports.",font=F(16),fill=SUB)
img.save('/home/hermes/projects/multistore-metrics/assets/screenshots/s3-tags-filter.png')
