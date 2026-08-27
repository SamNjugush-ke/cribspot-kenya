#!/usr/bin/env python3
import csv, json, os, random, re, sys, time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from urllib.parse import urljoin, urlparse, parse_qs
import requests
from bs4 import BeautifulSoup

BASE='https://www.tveta.go.ke'; COURSES=BASE+'/tvet-courses/'
OUT=os.environ.get('TVETA_OUT','tveta-retry-output'); WORKERS=int(os.environ.get('TVETA_WORKERS','3')); TIMEOUT=int(os.environ.get('TVETA_TIMEOUT','40'))
os.makedirs(OUT,exist_ok=True)
UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/151 Safari/537.36'

def n(s): return re.sub(r'\s+',' ',(s or '').replace('\xa0',' ')).strip()
def get(u, tries=8):
    err=''
    sess=requests.Session()
    sess.headers.update({'User-Agent':UA,'Accept':'text/html,application/xhtml+xml','Accept-Language':'en-US,en;q=0.9','Connection':'close'})
    for i in range(tries):
        try:
            # cache-buster is harmless to PHP query parsing and can avoid transient intermediary cache errors
            sep='&' if '?' in u else '?'
            uu=f'{u}{sep}_retry={int(time.time()*1000)}_{i}'
            r=sess.get(uu,timeout=TIMEOUT,allow_redirects=True)
            if r.status_code==200 and len(r.text)>500:
                return r.text,r.url,''
            err=f'HTTP {r.status_code} len={len(r.text)}'
            if r.status_code in (404,410): break
        except Exception as e:
            err=f'{type(e).__name__}: {e}'
        time.sleep(min(18, 1.0*(2**i)) + random.random()*0.8)
    return '',u,err

def hr(t):
    hs=[n(x.get_text(' ',strip=True)) for x in t.find_all('th')]; rs=[]
    for tr in t.find_all('tr'):
        td=tr.find_all('td')
        if td: rs.append((td,[n(x.get_text(' ',strip=True)) for x in td]))
    return hs,rs

def ci(h,*keys):
    for k in keys:
        for i,x in enumerate(h):
            if k.casefold() in x.casefold(): return i
    return None

def bucket(s):
    s=(s or '').casefold()
    return 'Deregistered' if 'deregister' in s else ('Expired License' if 'expired' in s else 'Registered & Licensed')

def parse_courses(html):
    out=[]; soup=BeautifulSoup(html,'html.parser')
    for t in soup.find_all('table'):
        h,rs=hr(t); a=ci(h,'Course Name','Course'); b=ci(h,'Level'); c=ci(h,'Examining Body','Exam Body')
        if None in (a,b,c): continue
        for td,x in rs:
            if len(x)<=max(a,b,c): continue
            link=''
            for cell in td:
                aa=cell.find('a',href=True)
                if aa and ('course' in aa['href'] or 'course_id' in aa['href']): link=urljoin(BASE,aa['href']); break
            cid=parse_qs(urlparse(link).query).get('course_id',[''])[0] if link else ''
            out.append({'course_id':cid,'course_name':x[a],'level':x[b],'examining_body':x[c],'course_url':link})
    return out

def parse_rel(course,html,u):
    out=[]; soup=BeautifulSoup(html,'html.parser')
    for t in soup.find_all('table'):
        h,rs=hr(t); a=ci(h,'Name'); b=ci(h,'Reg. Number','Reg. No','Registration Number'); c=ci(h,'Category'); d=ci(h,'Type'); e=ci(h,'County'); f=ci(h,'Expiry Date'); g=ci(h,'Status')
        if None in (a,b,e,g): continue
        for td,x in rs:
            if len(x)<=max(a,b,e,g) or not x[b].startswith('TVETA/'): continue
            link=''
            for aa in td[-1].find_all('a',href=True): link=urljoin(BASE,aa['href']); break
            out.append({'course_id':course['course_id'],'course_name':course['course_name'],'level':course['level'],'examining_body':course['examining_body'],
                        'registration_number':x[b],'institution_name':x[a],
                        'category':x[c] if c is not None and c<len(x) else '',
                        'institution_type':x[d] if d is not None and d<len(x) else '',
                        'county':x[e],'expiry_date':x[f] if f is not None and f<len(x) else '',
                        'registration_status':x[g],'register':bucket(x[g]),'institution_detail_url':link,
                        'course_url':u,'source_type':'National Course Register > Course Page (Retry)'})
    return out

def wc(path,rows,cols):
    with open(path,'w',newline='',encoding='utf-8-sig') as f:
        w=csv.DictWriter(f,fieldnames=cols,extrasaction='ignore');w.writeheader();w.writerows(rows)

def main():
    ids=[x.strip() for x in open('tools/tveta_retry_ids.txt',encoding='utf-8') if x.strip()]
    h,u,e=get(COURSES,tries=8)
    if not h: raise RuntimeError('course register failed: '+e)
    all_courses=parse_courses(h); byid={c['course_id']:c for c in all_courses if c['course_id']}
    missing_meta=[i for i in ids if i not in byid]
    targets=[byid[i] for i in ids if i in byid]
    print('retry ids',len(ids),'targets',len(targets),'missing meta',len(missing_meta),flush=True)
    rel=[]; fails=[]
    def one(c):
        # canonical URL from register first; fallback direct canonical if absent
        url=c['course_url'] or f'{BASE}/course/?course_id={c["course_id"]}'
        hh,uu,ee=get(url,tries=8)
        if not hh: return c,[],ee
        rr=parse_rel(c,hh,uu)
        # A valid course page may legitimately list zero institutions; accept page if it contains course content/table structure.
        return c,rr,''
    with ThreadPoolExecutor(max_workers=WORKERS) as ex:
        fs={ex.submit(one,c):c for c in targets}; done=0
        for f in as_completed(fs):
            c,rr,ee=f.result();done+=1
            if ee: fails.append({'stage':'course_page_retry','key':c['course_id'],'url':c['course_url'],'error':ee})
            else: rel.extend(rr)
            if done%25==0: print('retried',done,'/',len(targets),'rels',len(rel),'fails',len(fails),flush=True)
    for x in missing_meta: fails.append({'stage':'course_metadata','key':x,'url':'','error':'course ID not present in live course register'})
    stats={'started_utc':datetime.now(timezone.utc).isoformat(),'requested_ids':len(ids),'targets':len(targets),
           'successful_pages':len(targets)-sum(f['stage']=='course_page_retry' for f in fails),
           'failed_pages':sum(f['stage']=='course_page_retry' for f in fails),'missing_metadata_ids':len(missing_meta),
           'relationship_rows':len(rel),'unique_relationship_keys':len({(n(x['registration_number']).casefold(),n(x['course_name']).casefold(),n(x['level']).casefold(),n(x['examining_body']).casefold()) for x in rel}),
           'finished_utc':datetime.now(timezone.utc).isoformat()}
    wc(OUT+'/retry_course_institution.csv',rel,['course_id','course_name','level','examining_body','registration_number','institution_name','category','institution_type','county','expiry_date','registration_status','register','institution_detail_url','course_url','source_type'])
    wc(OUT+'/retry_failures.csv',fails,['stage','key','url','error'])
    with open(OUT+'/retry_stats.json','w') as f: json.dump(stats,f,indent=2)
    print(json.dumps(stats,indent=2),flush=True)
    if fails: sys.exit(2)
if __name__=='__main__': main()
