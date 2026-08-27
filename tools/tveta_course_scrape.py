#!/usr/bin/env python3
import csv, json, os, re, sys, time, random
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from urllib.parse import urljoin, urlparse, parse_qs
import requests
from bs4 import BeautifulSoup

BASE='https://www.tveta.go.ke'; INST=BASE+'/accredited-tvet-institutions/'; COURSES=BASE+'/tvet-courses/'
OUT=os.environ.get('TVETA_OUT','tveta-fast-output'); WORKERS=int(os.environ.get('TVETA_WORKERS','32')); TIMEOUT=25
os.makedirs(OUT,exist_ok=True)
HEAD={'User-Agent':'Mozilla/5.0 (compatible; TVETA-research-database/1.0)','Accept':'text/html'}
def n(s): return re.sub(r'\s+',' ',(s or '').replace('\xa0',' ')).strip()
def get(u,tries=4):
  err=''
  for i in range(tries):
    try:
      r=requests.get(u,headers=HEAD,timeout=TIMEOUT)
      if r.status_code==200 and len(r.text)>300:return r.text,r.url,''
      err=f'HTTP {r.status_code} len={len(r.text)}'
    except Exception as e: err=f'{type(e).__name__}: {e}'
    time.sleep(.35*(2**i)+random.random()*.25)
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
      if k.casefold() in x.casefold():return i
  return None
def bucket(s):
  s=s.casefold()
  return 'Deregistered' if 'deregister' in s else ('Expired License' if 'expired' in s else 'Registered & Licensed')

def parse_inst(html):
  out=[]; soup=BeautifulSoup(html,'html.parser')
  for t in soup.find_all('table'):
    h,rs=hr(t); a=ci(h,'Name'); b=ci(h,'Reg. No','Registration No'); c=ci(h,'Category'); d=ci(h,'Type'); e=ci(h,'County'); f=ci(h,'Expiry Date'); g=ci(h,'Status')
    if None in (a,b,e,g):continue
    for td,x in rs:
      if len(x)<=max(a,b,e,g) or not x[b].startswith('TVETA/'):continue
      link=''
      for aa in td[-1].find_all('a',href=True):link=urljoin(BASE,aa['href']);break
      out.append({'institution_name':x[a],'registration_number':x[b],'register':bucket(x[g]),'registration_status':x[g],
        'category':x[c] if c is not None and c<len(x) else '','institution_type':x[d] if d is not None and d<len(x) else '',
        'county':x[e],'expiry_date':x[f] if f is not None and f<len(x) else '','detail_url':link,'source_url':INST})
  return out

def parse_courses(html):
  out=[]; soup=BeautifulSoup(html,'html.parser')
  for t in soup.find_all('table'):
    h,rs=hr(t); a=ci(h,'Course Name','Course'); b=ci(h,'Level'); c=ci(h,'Examining Body','Exam Body')
    if None in (a,b,c):continue
    for td,x in rs:
      if len(x)<=max(a,b,c):continue
      link=''
      for cell in td:
        aa=cell.find('a',href=True)
        if aa and ('course' in aa['href'] or 'course_id' in aa['href']):link=urljoin(BASE,aa['href']);break
      cid=parse_qs(urlparse(link).query).get('course_id',[''])[0] if link else ''
      out.append({'course_id':cid,'course_name':x[a],'level':x[b],'examining_body':x[c],'course_url':link,'source_url':COURSES})
  return out

def parse_rel(course,html,u):
  out=[]; soup=BeautifulSoup(html,'html.parser')
  for t in soup.find_all('table'):
    h,rs=hr(t); a=ci(h,'Name'); b=ci(h,'Reg. Number','Reg. No','Registration Number'); c=ci(h,'Category'); d=ci(h,'Type'); e=ci(h,'County'); f=ci(h,'Expiry Date'); g=ci(h,'Status')
    if None in (a,b,e,g):continue
    for td,x in rs:
      if len(x)<=max(a,b,e,g) or not x[b].startswith('TVETA/'):continue
      link=''
      for aa in td[-1].find_all('a',href=True):link=urljoin(BASE,aa['href']);break
      out.append({'course_id':course['course_id'],'course_name':course['course_name'],'level':course['level'],'examining_body':course['examining_body'],
        'registration_number':x[b],'institution_name':x[a],'category':x[c] if c is not None and c<len(x) else '',
        'institution_type':x[d] if d is not None and d<len(x) else '','county':x[e],'expiry_date':x[f] if f is not None and f<len(x) else '',
        'registration_status':x[g],'register':bucket(x[g]),'institution_detail_url':link,'course_url':u,'source_type':'National Course Register > Course Page'})
  return out

def wc(path,rows,cols):
  with open(path,'w',newline='',encoding='utf-8-sig') as f:
    w=csv.DictWriter(f,fieldnames=cols,extrasaction='ignore');w.writeheader();w.writerows(rows)

def main():
  started=datetime.now(timezone.utc).isoformat(); fails=[]
  h,u,e=get(INST); assert h,e
  ir=parse_inst(h); unique={x['registration_number']:x for x in ir}; inst=list(unique.values()); print('institution raw',len(ir),'unique',len(inst),flush=True)
  h,u,e=get(COURSES); assert h,e
  courses=parse_courses(h); print('courses',len(courses),flush=True)
  rel=[]
  def one(c):
    if not c['course_url']:return c,[],'missing URL'
    h,u,e=get(c['course_url']); return (c,parse_rel(c,h,u),'' if h else e) if h else (c,[],e)
  with ThreadPoolExecutor(max_workers=WORKERS) as ex:
    fs={ex.submit(one,c):c for c in courses}; done=0
    for f in as_completed(fs):
      c,r,e=f.result();done+=1
      if e:fails.append({'stage':'course_page','key':c['course_id'] or c['course_name'],'url':c['course_url'],'error':e})
      else:rel.extend(r)
      if done%100==0:print('done',done,'/',len(courses),'relationships',len(rel),'fail',len(fails),flush=True)
  stats={'started_utc':started,'finished_utc':datetime.now(timezone.utc).isoformat(),'institution_register_raw_rows':len(ir),
    'institution_register_unique_registrations':len(inst),'registered_licensed_rows':sum(x['register']=='Registered & Licensed' for x in ir),
    'expired_license_rows':sum(x['register']=='Expired License' for x in ir),'deregistered_rows':sum(x['register']=='Deregistered' for x in ir),
    'course_register_rows':len(courses),'course_pages_success':len(courses)-len(fails),'course_pages_failed':len(fails),
    'course_institution_raw_rows':len(rel),'unique_relationship_keys':len({(n(x['registration_number']).casefold(),n(x['course_name']).casefold(),n(x['level']).casefold(),n(x['examining_body']).casefold()) for x in rel})}
  wc(OUT+'/institutions_register_raw.csv',ir,['institution_name','registration_number','register','registration_status','category','institution_type','county','expiry_date','detail_url','source_url'])
  wc(OUT+'/institutions_register.csv',inst,['institution_name','registration_number','register','registration_status','category','institution_type','county','expiry_date','detail_url','source_url'])
  wc(OUT+'/courses_register.csv',courses,['course_id','course_name','level','examining_body','course_url','source_url'])
  wc(OUT+'/course_institution_raw.csv',rel,['course_id','course_name','level','examining_body','registration_number','institution_name','category','institution_type','county','expiry_date','registration_status','register','institution_detail_url','course_url','source_type'])
  wc(OUT+'/failures.csv',fails,['stage','key','url','error'])
  open(OUT+'/stats.json','w').write(json.dumps(stats,indent=2)); print(json.dumps(stats,indent=2),flush=True)
  if fails:sys.exit(2)
main()
