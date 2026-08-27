#!/usr/bin/env python3
import csv, json, os, re, sqlite3, sys, time, random
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from urllib.parse import urljoin, urlparse, parse_qs, quote

import requests
from bs4 import BeautifulSoup

BASE = "https://www.tveta.go.ke"
INST_URL = BASE + "/accredited-tvet-institutions/"
COURSES_URL = BASE + "/tvet-courses/"
OUT = os.environ.get("TVETA_OUT", "tveta-output")
WORKERS = int(os.environ.get("TVETA_WORKERS", "12"))
TIMEOUT = int(os.environ.get("TVETA_TIMEOUT", "35"))
UA = "Mozilla/5.0 (compatible; TVETA-research-database/1.0; +https://www.tveta.go.ke/)"
os.makedirs(OUT, exist_ok=True)


def norm(s):
    return re.sub(r"\s+", " ", (s or "").replace("\xa0", " ")).strip()


def fetch(url, tries=5):
    last = None
    for i in range(tries):
        try:
            r = requests.get(url, headers={"User-Agent": UA, "Accept": "text/html,application/xhtml+xml"}, timeout=TIMEOUT)
            if r.status_code == 200 and len(r.text) > 300:
                return r.text, r.url, None
            last = f"HTTP {r.status_code} len={len(r.text)}"
            if r.status_code in (404, 410):
                break
        except Exception as e:
            last = f"{type(e).__name__}: {e}"
        time.sleep(min(8, 0.6 * (2 ** i)) + random.random() * 0.4)
    return None, url, last or "unknown fetch error"


def headers_and_rows(table):
    headers = [norm(x.get_text(" ", strip=True)) for x in table.find_all("th")]
    rows = []
    for tr in table.find_all("tr"):
        tds = tr.find_all("td")
        if not tds:
            continue
        cells = [norm(td.get_text(" ", strip=True)) for td in tds]
        rows.append((tds, cells))
    return headers, rows


def col_index(headers, *needles):
    hs = [h.casefold() for h in headers]
    for needle in needles:
        n = needle.casefold()
        for i, h in enumerate(hs):
            if n == h or n in h:
                return i
    return None


def register_bucket(status):
    s = (status or "").casefold()
    if "deregister" in s or "de-register" in s:
        return "Deregistered"
    if "expired" in s:
        return "Expired License"
    return "Registered & Licensed"


def parse_institution_register(html):
    soup = BeautifulSoup(html, "html.parser")
    out = []
    for table in soup.find_all("table"):
        headers, rows = headers_and_rows(table)
        i_name = col_index(headers, "name")
        i_reg = col_index(headers, "reg. no", "reg. number", "registration no")
        i_cat = col_index(headers, "category")
        i_type = col_index(headers, "type")
        i_county = col_index(headers, "county")
        i_exp = col_index(headers, "expiry date")
        i_status = col_index(headers, "status")
        if i_name is None or i_reg is None or i_county is None or i_status is None:
            continue
        for tds, c in rows:
            if len(c) <= max(i_name, i_reg, i_county, i_status):
                continue
            reg = c[i_reg]
            if not reg.startswith("TVETA/"):
                continue
            href = ""
            for a in tds[-1].find_all("a", href=True):
                href = urljoin(BASE, a["href"])
                break
            if not href:
                href = BASE + "/institution-details/?details=" + quote(reg, safe="/")
            status = c[i_status]
            out.append({
                "institution_name": c[i_name], "registration_number": reg,
                "category": c[i_cat] if i_cat is not None and i_cat < len(c) else "",
                "institution_type": c[i_type] if i_type is not None and i_type < len(c) else "",
                "county": c[i_county], "expiry_date": c[i_exp] if i_exp is not None and i_exp < len(c) else "",
                "registration_status": status, "register": register_bucket(status),
                "detail_url": href, "source_url": INST_URL
            })
    # keep all raw register rows; create dedup stats separately
    return out


def parse_course_register(html):
    soup = BeautifulSoup(html, "html.parser")
    out = []
    for table in soup.find_all("table"):
        headers, rows = headers_and_rows(table)
        i_course = col_index(headers, "course name", "course")
        i_level = col_index(headers, "level")
        i_exam = col_index(headers, "examining body", "exam body")
        if i_course is None or i_level is None or i_exam is None:
            continue
        for tds, c in rows:
            if len(c) <= max(i_course, i_level, i_exam):
                continue
            href = ""
            for td in tds:
                a = td.find("a", href=True)
                if a and ("course" in a["href"] or "course_id" in a["href"]):
                    href = urljoin(BASE, a["href"])
                    break
            course_id = ""
            if href:
                course_id = parse_qs(urlparse(href).query).get("course_id", [""])[0]
            out.append({
                "course_id": course_id, "course_name": c[i_course], "level": c[i_level],
                "examining_body": c[i_exam], "course_url": href, "source_url": COURSES_URL
            })
    return out


def parse_course_page(course, html, final_url):
    soup = BeautifulSoup(html, "html.parser")
    rels = []
    for table in soup.find_all("table"):
        headers, rows = headers_and_rows(table)
        i_name = col_index(headers, "name")
        i_reg = col_index(headers, "reg. number", "reg. no", "registration number")
        i_cat = col_index(headers, "category")
        i_type = col_index(headers, "type")
        i_county = col_index(headers, "county")
        i_exp = col_index(headers, "expiry date")
        i_status = col_index(headers, "status")
        if i_name is None or i_reg is None or i_county is None or i_status is None:
            continue
        for tds, c in rows:
            if len(c) <= max(i_name, i_reg, i_county, i_status):
                continue
            reg = c[i_reg]
            if not reg.startswith("TVETA/"):
                continue
            durl = ""
            for a in tds[-1].find_all("a", href=True):
                durl = urljoin(BASE, a["href"]); break
            rels.append({
                "course_id": course["course_id"], "course_name": course["course_name"],
                "level": course["level"], "examining_body": course["examining_body"],
                "registration_number": reg, "institution_name": c[i_name],
                "category": c[i_cat] if i_cat is not None and i_cat < len(c) else "",
                "institution_type": c[i_type] if i_type is not None and i_type < len(c) else "",
                "county": c[i_county], "expiry_date": c[i_exp] if i_exp is not None and i_exp < len(c) else "",
                "registration_status": c[i_status], "register": register_bucket(c[i_status]),
                "institution_detail_url": durl, "course_url": final_url,
                "source_type": "National Course Register > Course Page"
            })
    return rels


def label_value(text, label):
    m = re.search(re.escape(label) + r"\s*:\s*([^\n\r]+)", text, re.I)
    return norm(m.group(1)) if m else ""


def parse_detail_page(reg_row, html, final_url):
    soup = BeautifulSoup(html, "html.parser")
    text = soup.get_text("\n", strip=True)
    detail = {
        "registration_number": label_value(text, "Registration Number") or reg_row["registration_number"],
        "institution_name": reg_row["institution_name"],
        "category": label_value(text, "Category") or reg_row["category"],
        "institution_type": label_value(text, "Type") or reg_row["institution_type"],
        "county": label_value(text, "County") or reg_row["county"],
        "registration_date": label_value(text, "Registration Date"),
        "expiry_date": label_value(text, "Expiry Date") or reg_row["expiry_date"],
        "registration_status": label_value(text, "Registration Status") or reg_row["registration_status"],
        "detail_url": final_url,
    }
    # heading before metadata is most reliable institution name if present
    h = soup.find(["h3","h4"], string=lambda x: x and norm(x) and "COURSES OFFERED" not in norm(x).upper())
    if h and "Accredited" not in norm(h.get_text(" ", strip=True)):
        detail["institution_name"] = norm(h.get_text(" ", strip=True))
    courses = []
    for table in soup.find_all("table"):
        headers, rows = headers_and_rows(table)
        i_course = col_index(headers, "course name", "course")
        i_level = col_index(headers, "level")
        i_exam = col_index(headers, "exam body", "examining body")
        if i_course is None or i_level is None or i_exam is None:
            continue
        for _, c in rows:
            if len(c) <= max(i_course, i_level, i_exam):
                continue
            courses.append({
                "registration_number": detail["registration_number"],
                "institution_name": detail["institution_name"],
                "course_name": c[i_course], "level": c[i_level], "examining_body": c[i_exam],
                "institution_detail_url": final_url, "source_type": "Institution Details"
            })
    return detail, courses


def write_csv(path, rows, fields):
    with open(path, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore")
        w.writeheader(); w.writerows(rows)


def main():
    started = datetime.now(timezone.utc).isoformat()
    failures = []
    print("Fetching official institution register...", flush=True)
    html, final, err = fetch(INST_URL)
    if not html: raise RuntimeError(f"Institution register failed: {err}")
    institutions_raw = parse_institution_register(html)
    print("institution register rows", len(institutions_raw), flush=True)

    print("Fetching official course register...", flush=True)
    html, final, err = fetch(COURSES_URL)
    if not html: raise RuntimeError(f"Course register failed: {err}")
    courses = parse_course_register(html)
    print("course register rows", len(courses), flush=True)

    # Deduplicate institution register by reg number, but retain raw CSV too.
    inst_by_reg = {}
    for r in institutions_raw:
        inst_by_reg[r["registration_number"]] = r
    institutions = list(inst_by_reg.values())

    # Crawl every course page in parallel.
    course_rels = []
    print("Crawling course -> institution pages...", flush=True)
    def do_course(c):
        if not c["course_url"]:
            return c, [], "missing course URL"
        h, u, e = fetch(c["course_url"])
        if not h: return c, [], e
        return c, parse_course_page(c, h, u), None
    with ThreadPoolExecutor(max_workers=WORKERS) as ex:
        futs = {ex.submit(do_course, c): c for c in courses}
        done = 0
        for fut in as_completed(futs):
            c, rels, e = fut.result(); done += 1
            if e:
                failures.append({"stage":"course_page","key":c.get("course_id") or c.get("course_name"),"url":c.get("course_url"),"error":e})
            else:
                course_rels.extend(rels)
            if done % 100 == 0: print("course pages", done, "/", len(courses), "rels", len(course_rels), "fail", len(failures), flush=True)

    # Crawl every institution detail page in parallel.
    details, detail_courses = [], []
    print("Crawling institution details -> courses...", flush=True)
    def do_inst(r):
        h, u, e = fetch(r["detail_url"])
        if not h: return r, None, [], e
        d, cr = parse_detail_page(r, h, u)
        return r, d, cr, None
    with ThreadPoolExecutor(max_workers=WORKERS) as ex:
        futs = {ex.submit(do_inst, r): r for r in institutions}
        done = 0
        for fut in as_completed(futs):
            r, d, cr, e = fut.result(); done += 1
            if e:
                failures.append({"stage":"institution_detail","key":r["registration_number"],"url":r["detail_url"],"error":e})
            else:
                details.append(d); detail_courses.extend(cr)
            if done % 200 == 0: print("detail pages", done, "/", len(institutions), "courses", len(detail_courses), "fail", len(failures), flush=True)

    # Exact-key reconciliation.
    def key(reg, c, l, e):
        return (norm(reg).casefold(), norm(c).casefold(), norm(l).casefold(), norm(e).casefold())
    course_keys = {key(r["registration_number"],r["course_name"],r["level"],r["examining_body"]) for r in course_rels}
    detail_keys = {key(r["registration_number"],r["course_name"],r["level"],r["examining_body"]) for r in detail_courses}

    stats = {
        "started_utc": started, "finished_utc": datetime.now(timezone.utc).isoformat(),
        "institution_register_raw_rows": len(institutions_raw),
        "institution_register_unique_registrations": len(institutions),
        "registered_licensed_rows": sum(r["register"]=="Registered & Licensed" for r in institutions_raw),
        "expired_license_rows": sum(r["register"]=="Expired License" for r in institutions_raw),
        "deregistered_rows": sum(r["register"]=="Deregistered" for r in institutions_raw),
        "course_register_rows": len(courses),
        "course_pages_success": len(courses) - sum(f["stage"]=="course_page" for f in failures),
        "course_pages_failed": sum(f["stage"]=="course_page" for f in failures),
        "course_institution_raw_rows": len(course_rels),
        "institution_detail_pages_success": len(details),
        "institution_detail_pages_failed": sum(f["stage"]=="institution_detail" for f in failures),
        "institution_detail_course_raw_rows": len(detail_courses),
        "course_relation_unique_keys": len(course_keys),
        "detail_relation_unique_keys": len(detail_keys),
        "exact_matched_keys": len(course_keys & detail_keys),
        "course_page_only_keys": len(course_keys - detail_keys),
        "institution_detail_only_keys": len(detail_keys - course_keys),
        "failure_count": len(failures),
    }

    write_csv(os.path.join(OUT,"institutions_register_raw.csv"), institutions_raw,
              ["institution_name","registration_number","register","registration_status","category","institution_type","county","expiry_date","detail_url","source_url"])
    write_csv(os.path.join(OUT,"institutions_register.csv"), institutions,
              ["institution_name","registration_number","register","registration_status","category","institution_type","county","expiry_date","detail_url","source_url"])
    write_csv(os.path.join(OUT,"courses_register.csv"), courses,
              ["course_id","course_name","level","examining_body","course_url","source_url"])
    write_csv(os.path.join(OUT,"course_institution_raw.csv"), course_rels,
              ["course_id","course_name","level","examining_body","registration_number","institution_name","category","institution_type","county","expiry_date","registration_status","register","institution_detail_url","course_url","source_type"])
    write_csv(os.path.join(OUT,"institution_details.csv"), details,
              ["registration_number","institution_name","category","institution_type","county","registration_date","expiry_date","registration_status","detail_url"])
    write_csv(os.path.join(OUT,"institution_detail_courses_raw.csv"), detail_courses,
              ["registration_number","institution_name","course_name","level","examining_body","institution_detail_url","source_type"])
    write_csv(os.path.join(OUT,"failures.csv"), failures,["stage","key","url","error"])
    with open(os.path.join(OUT,"stats.json"),"w",encoding="utf-8") as f: json.dump(stats,f,indent=2)

    # SQLite audit copy.
    db = sqlite3.connect(os.path.join(OUT,"tveta_kenya_raw.sqlite"))
    for name, rows in [("institutions",institutions),("courses",courses),("course_institution",course_rels),("institution_details",details),("detail_courses_raw",detail_courses),("failures",failures)]:
        if not rows: continue
        cols = list(rows[0].keys())
        db.execute(f'DROP TABLE IF EXISTS "{name}"')
        db.execute(f'CREATE TABLE "{name}" (' + ','.join('"'+c+'" TEXT' for c in cols) + ')')
        db.executemany(f'INSERT INTO "{name}" VALUES ('+','.join('?' for _ in cols)+')', [[r.get(c,"") for c in cols] for r in rows])
    db.commit(); db.close()

    print(json.dumps(stats, indent=2), flush=True)
    # Strict completeness exit: course pages should all succeed; details failures are logged but do not erase course relationships.
    if stats["course_pages_failed"]:
        print("WARNING: some course pages failed; artifact retained for retries", file=sys.stderr)
        sys.exit(2)

if __name__ == "__main__":
    main()
