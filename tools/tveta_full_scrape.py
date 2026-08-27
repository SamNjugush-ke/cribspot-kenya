#!/usr/bin/env python3
import csv,json,os,re,time,random,sqlite3,traceback
from concurrent.futures import ThreadPoolExecutor,as_completed
from datetime import datetime,timezone
from urllib.parse import urljoin,urlparse,parse_qs,quote
import requests
from bs4 import BeautifulSoup
BASE='https://www.tveta.go.ke'; INST=BASE+'/accredited-tvet-institutions/'; COURSES=BASE+'/tvet-courses/'
OUT='tveta-output'; WORKERS=int(os.environ.get('TVETA_WORKERS','14')); os.makedirs(OUT,exist_ok=True)
H={'User-Agent':'Mozilla/5.0 (compatible; TVETA-research-database/1.0)'}
def norm(x): return re.sub(r'\s+',' ',(x or '').replace('\xa0',' ')).strip()
def fetch(url,tries=5):
    err=''
    for i in range(tries):
        try:
            r=requests.get(url,headers=H,timeout=40)
            if r.status_code==200 and len(r.text)>300:return r.text,r.url,''
            err=f'HTTP {r.status_code} len={len(r.text)}'
            if r.status_code in (404,410):break
        except Exception as e: err=f'{type(e).__name__}: {e}'
        time.sleep(min(8,.7*2**i)+random.random()/3)
    return '',url,err
def tab(t):
    hs=[norm(x.get_text(' ',strip=True)) for x in t.find_all('th')]; rs=[]
    for tr in t.find_all('tr'):
        td=tr.find_all('td')
        if td: rs.append((td,[norm(x.get_text(' ',strip=True)) for x in td]))
    return hs,rs
def ci(hs,*names):
    hs=[x.casefold() for x in hs]
    for n in names:
        n=n.casefold()
        for i,h in enumerate(hs):
            if h==n or n in h:return i
    return None
def bucket(s):
    s=(s or '').casefold()
    if 'deregister' in s or 'de-register' in s:return 'Deregistered'
    if 'expired' in s:return 'Expired License'
    return 'Registered & Licensed'
def safe(row,i): return row[i] if i is not None and i < len(row) else ''
def institution_register(html):
    out=[]; soup=BeautifulSoup(html,'html.parser')
    for t in soup.find_all('table'):
        hs,rs=tab(t); ix={k:ci(hs,*v) for k,v in {'name':('name',),'reg':('reg. no','reg. number','registration no'),'cat':('category',),'typ':('type',),'county':('county',),'exp':('expiry date',),'status':('status',)}.items()}
        if any(ix[k] is None for k in ('name','reg','county','status')):continue
        need=max(ix[k] for k in ('name','reg','county','status'))
        for td,c in rs:
            if len(c)<=need:continue
            reg=safe(c,ix['reg'])
            if not reg.startswith('TVETA/'):continue
            href=''
            for a in td[-1].find_all('a',href=True):href=urljoin(BASE,a['href']);break
            status=safe(c,ix['status'])
            out.append({'institution_name':safe(c,ix['name']),'registration_number':reg,'register':bucket(status),'registration_status':status,'category':safe(c,ix['cat']),'institution_type':safe(c,ix['typ']),'county':safe(c,ix['county']),'expiry_date':safe(c,ix['exp']),'detail_url':href or BASE+'/institution-details/?details='+quote(reg,safe='/'),'source_url':INST})
    return out
def course_register(html):
    out=[]; soup=BeautifulSoup(html,'html.parser')
    for t in soup.find_all('table'):
        hs,rs=tab(t); a,b,c=ci(hs,'course name','course'),ci(hs,'level'),ci(hs,'examining body','exam body')
        if None in (a,b,c):continue
        need=max(a,b,c)
        for td,row in rs:
            if len(row)<=need:continue
            href=''
            for x in td:
                q=x.find('a',href=True)
                if q and ('course' in q['href'] or 'course_id' in q['href']):href=urljoin(BASE,q['href']);break
            cid=parse_qs(urlparse(href).query).get('course_id',[''])[0] if href else ''
            out.append({'course_id':cid,'course_name':row[a],'level':row[b],'examining_body':row[c],'course_url':href,'source_url':COURSES})
    return out
def course_page(course,html,url):
    out=[]; soup=BeautifulSoup(html,'html.parser')
    for t in soup.find_all('table'):
        hs,rs=tab(t); ix={k:ci(hs,*v) for k,v in {'name':('name',),'reg':('reg. number','reg. no','registration number'),'cat':('category',),'typ':('type',),'county':('county',),'exp':('expiry date',),'status':('status',)}.items()}
        if any(ix[k] is None for k in ('name','reg','county','status')):continue
        need=max(ix[k] for k in ('name','reg','county','status'))
        for td,row in rs:
            if len(row)<=need:continue
            reg=safe(row,ix['reg'])
            if not reg.startswith('TVETA/'):continue
            d=''
            for a in td[-1].find_all('a',href=True):d=urljoin(BASE,a['href']);break
            st=safe(row,ix['status'])
            out.append({'course_id':course['course_id'],'course_name':course['course_name'],'level':course['level'],'examining_body':course['examining_body'],'registration_number':reg,'institution_name':safe(row,ix['name']),'category':safe(row,ix['cat']),'institution_type':safe(row,ix['typ']),'county':safe(row,ix['county']),'expiry_date':safe(row,ix['exp']),'registration_status':st,'register':bucket(st),'institution_detail_url':d,'course_url':url,'source_type':'National Course Register > Course Page'})
    return out
def label(text,l):
    m=re.search(re.escape(l)+r'\s*:\s*([^\n\r]+)',text,re.I);return norm(m.group(1)) if m else ''
def detail_page(src,html,url):
    soup=BeautifulSoup(html,'html.parser'); text=soup.get_text('\n',strip=True)
    d={'registration_number':label(text,'Registration Number') or src['registration_number'],'institution_name':src['institution_name'],'category':label(text,'Category') or src['category'],'institution_type':label(text,'Type') or src['institution_type'],'county':label(text,'County') or src['county'],'registration_date':label(text,'Registration Date'),'expiry_date':label(text,'Expiry Date') or src['expiry_date'],'registration_status':label(text,'Registration Status') or src['registration_status'],'detail_url':url}
    cr=[]
    for t in soup.find_all('table'):
        hs,rs=tab(t); a,b,c=ci(hs,'course name','course'),ci(hs,'level'),ci(hs,'exam body','examining body')
        if None in (a,b,c):continue
        need=max(a,b,c)
        for _,row in rs:
            if len(row)<=need:continue
            cr.append({'registration_number':d['registration_number'],'institution_name':d['institution_name'],'course_name':row[a],'level':row[b],'examining_body':row[c],'institution_detail_url':url,'source_type':'Institution Details'})
    return d,cr
def wc(path,rows,fields):
    with open(path,'w',encoding='utf-8-sig',newline='') as f:
        w=csv.DictWriter(f,fieldnames=fields,extrasaction='ignore');w.writeheader();w.writerows(rows)
def checkpoint(name,rows,fields=None):
    if fields is None: fields=list(rows[0]) if rows else ['empty']
    wc(OUT+'/'+name,rows,fields)
def main():
    started=datetime.now(timezone.utc).isoformat(); fail=[]
    h,_,e=fetch(INST); assert h,e; ir=institution_register(h); print('institution raw',len(ir),flush=True)
    byreg={x['registration_number']:x for x in ir}; institutions=list(byreg.values())
    checkpoint('institutions_register_raw.csv',ir);checkpoint('institutions_register.csv',institutions)
    h,_,e=fetch(COURSES); assert h,e; courses=course_register(h); print('courses',len(courses),flush=True);checkpoint('courses_register.csv',courses)
    rel=[]
    def fc(c):
        try:
            if not c['course_url']:return c,[],'missing URL'
            h,u,e=fetch(c['course_url']);return (c,course_page(c,h,u),'') if h else (c,[],e)
        except Exception as ex:return c,[],f'parser {type(ex).__name__}: {ex}'
    with ThreadPoolExecutor(max_workers=WORKERS) as ex:
        fs=[ex.submit(fc,c) for c in courses]
        for n,f in enumerate(as_completed(fs),1):
            c,x,e=f.result();rel+=x
            if e:fail.append({'stage':'course_page','key':c.get('course_id') or c['course_name'],'url':c['course_url'],'error':e})
            if n%100==0:print('course pages',n,'/',len(courses),'rels',len(rel),'fail',len(fail),flush=True)
    checkpoint('course_institution_raw.csv',rel,list(rel[0]) if rel else ['course_id']);checkpoint('failures.csv',fail,['stage','key','url','error'])
    print('course crawl checkpoint rows',len(rel),'failures',len(fail),flush=True)
    details=[];dcr=[]
    def fi(r):
        try:
            h,u,e=fetch(r['detail_url'])
            if not h:return r,None,[],e
            d,c=detail_page(r,h,u);return r,d,c,''
        except Exception as ex:return r,None,[],f'parser {type(ex).__name__}: {ex}'
    with ThreadPoolExecutor(max_workers=WORKERS) as ex:
        fs=[ex.submit(fi,r) for r in institutions]
        for n,f in enumerate(as_completed(fs),1):
            r,d,c,e=f.result()
            if e:fail.append({'stage':'institution_detail','key':r['registration_number'],'url':r['detail_url'],'error':e})
            else:details.append(d);dcr+=c
            if n%200==0:print('detail pages',n,'/',len(institutions),'courses',len(dcr),'fail',len(fail),flush=True)
    checkpoint('institution_details.csv',details,list(details[0]) if details else ['registration_number']);checkpoint('institution_detail_courses_raw.csv',dcr,list(dcr[0]) if dcr else ['registration_number']);checkpoint('failures.csv',fail,['stage','key','url','error'])
    key=lambda r:(norm(r['registration_number']).casefold(),norm(r['course_name']).casefold(),norm(r['level']).casefold(),norm(r['examining_body']).casefold())
    ck={key(x) for x in rel};dk={key(x) for x in dcr}
    stats={'started_utc':started,'finished_utc':datetime.now(timezone.utc).isoformat(),'institution_register_raw_rows':len(ir),'institution_register_unique_registrations':len(institutions),'registered_licensed_rows':sum(x['register']=='Registered & Licensed' for x in ir),'expired_license_rows':sum(x['register']=='Expired License' for x in ir),'deregistered_rows':sum(x['register']=='Deregistered' for x in ir),'course_register_rows':len(courses),'course_pages_success':len(courses)-sum(x['stage']=='course_page' for x in fail),'course_pages_failed':sum(x['stage']=='course_page' for x in fail),'course_institution_raw_rows':len(rel),'institution_detail_pages_success':len(details),'institution_detail_pages_failed':sum(x['stage']=='institution_detail' for x in fail),'institution_detail_course_raw_rows':len(dcr),'course_relation_unique_keys':len(ck),'detail_relation_unique_keys':len(dk),'exact_matched_keys':len(ck&dk),'course_page_only_keys':len(ck-dk),'institution_detail_only_keys':len(dk-ck),'failure_count':len(fail)}
    with open(OUT+'/stats.json','w') as f:json.dump(stats,f,indent=2)
    db=sqlite3.connect(OUT+'/tveta_kenya_raw.sqlite')
    for name,rows in [('institutions',institutions),('courses',courses),('course_institution',rel),('institution_details',details),('detail_courses_raw',dcr),('failures',fail)]:
        if not rows:continue
        cols=list(rows[0]);db.execute(f'DROP TABLE IF EXISTS "{name}"');db.execute(f'CREATE TABLE "{name}" ('+','.join('"'+c+'" TEXT' for c in cols)+')');db.executemany(f'INSERT INTO "{name}" VALUES ('+','.join('?' for _ in cols)+')',[[r.get(c,'') for c in cols] for r in rows])
    db.commit();db.close();print(json.dumps(stats,indent=2),flush=True)
if __name__=='__main__':main()
