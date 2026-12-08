import argparse
import json
import sqlite3
import webbrowser
from contextlib import closing
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parent
COLORS = ("violet", "green", "orange", "blue", "pink", "gold")
KINDS = ("Homework", "Exam", "Project", "Quiz", "Reading", "Other")
COURSE_FIELDS = ("name", "code", "color")
TASK_FIELDS = ("title", "course_id", "kind", "due", "notes", "done")
ASSETS = {
    "/": ("index.html", "text/html"),
    "/styles.css": ("styles.css", "text/css"),
    "/planner.js": ("planner.js", "text/javascript"),
}


def connect(path):
    connection = sqlite3.connect(path)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return connection


def initialize(path, demo):
    with closing(connect(path)) as db, db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS courses (
                id INTEGER PRIMARY KEY, name TEXT NOT NULL,
                code TEXT NOT NULL, color TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS tasks (
                id INTEGER PRIMARY KEY, title TEXT NOT NULL,
                course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
                kind TEXT NOT NULL, due TEXT NOT NULL, notes TEXT NOT NULL,
                done INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY);
        """)
        first_run = db.execute("INSERT OR IGNORE INTO settings VALUES ('initialized')").rowcount
        if not first_run or not demo:
            return
        db.executemany("INSERT INTO courses (name, code, color) VALUES (?, ?, ?)", [
            ("برنامه‌نویسی پیشرفته", "CS 204", "violet"),
            ("ریاضیات گسسته", "MATH 210", "green"),
            ("فیزیک ۱", "PHYS 101", "orange"),
            ("نگارش دانشگاهی", "ENG 110", "blue"),
            ("مبانی روان‌شناسی", "PSYC 101", "pink"),
        ])
        today = datetime.now().replace(second=0, microsecond=0)
        examples = [
            ("تمرین کارگاهی برنامه‌نویسی شیءگرا", 1, "Homework", 0, 18, False),
            ("آزمون منطق و اثبات", 2, "Quiz", 1, 10, False),
            ("تهیهٔ کتاب‌شناسی توصیفی", 4, "Homework", 2, 17, False),
            ("میان‌ترم مکانیک", 3, "Exam", 3, 9, False),
            ("مطالعهٔ شناخت و حافظه", 5, "Reading", 5, 16, False),
            ("پیشنهاد پروژهٔ پایان ترم", 1, "Project", 7, 14, False),
            ("کاربرگ ایمنی آزمایشگاه", 3, "Homework", -1, 12, True),
            ("تمرین‌های نظریهٔ مجموعه‌ها", 2, "Homework", -2, 16, True),
        ]
        for title, course, kind, offset, hour, done in examples:
            due = (today + timedelta(days=offset)).replace(hour=hour, minute=0)
            db.execute(
                "INSERT INTO tasks (title, course_id, kind, due, notes, done) VALUES (?, ?, ?, ?, ?, ?)",
                (title, course, kind, due.isoformat(timespec="minutes"), "", done),
            )


def bounded_text(value, label, limit, required=True):
    if not isinstance(value, str):
        raise ValueError(f"«{label}» باید متن باشد.")
    value = value.strip()
    if required and not value:
        raise ValueError(f"«{label}» را وارد کنید.")
    if len(value) > limit:
        raise ValueError(f"«{label}» طولانی‌تر از حد مجاز ({limit} نویسه) است.")
    return value


def course_values(data):
    color = data.get("color")
    if color not in COLORS:
        raise ValueError("یک رنگ برای درس انتخاب کنید.")
    return (
        bounded_text(data.get("name"), "نام درس", 80),
        bounded_text(data.get("code", ""), "کد درس", 18, required=False),
        color,
    )


def task_values(data, db):
    course = data.get("course_id")
    if type(course) is not int or not db.execute(
        "SELECT 1 FROM courses WHERE id = ?", (course,)
    ).fetchone():
        raise ValueError("یکی از درس‌های ثبت‌شده را انتخاب کنید.")
    kind = data.get("kind")
    if kind not in KINDS:
        raise ValueError("نوع فعالیت را انتخاب کنید.")
    due = data.get("due")
    try:
        if datetime.fromisoformat(due).isoformat(timespec="minutes") != due:
            raise ValueError
    except (TypeError, ValueError):
        raise ValueError("تاریخ و ساعت معتبر وارد کنید.") from None
    done = data.get("done", False)
    if type(done) is not bool:
        raise ValueError("وضعیت انجام فعالیت معتبر نیست.")
    return (
        bounded_text(data.get("title"), "عنوان فعالیت", 100),
        course, kind, due, bounded_text(data.get("notes", ""), "یادداشت", 1000, required=False), done,
    )


class PlannerHandler(BaseHTTPRequestHandler):
    def send_content(self, status, data, media_type):
        self.send_response(status)
        self.send_header("Content-Type", f"{media_type}; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(data)

    def send_json(self, status, data):
        self.send_content(status, json.dumps(data).encode(), "application/json")

    def do_GET(self):
        path = urlsplit(self.path).path
        if path in ASSETS:
            name, media_type = ASSETS[path]
            self.send_content(200, (ROOT / "static" / name).read_bytes(), media_type)
        elif path == "/api/planner":
            with closing(connect(self.server.database)) as db:
                courses = [dict(row) for row in db.execute("SELECT * FROM courses ORDER BY id")]
                tasks = [dict(row) for row in db.execute("SELECT * FROM tasks ORDER BY due, id")]
            self.send_json(200, {"courses": courses, "tasks": tasks})
        else:
            self.send_json(404, {"error": "صفحه پیدا نشد."})

    def read_data(self):
        if self.headers.get_content_type() != "application/json":
            raise ValueError("درخواست باید در قالب JSON باشد.")
        length = int(self.headers.get("Content-Length", 0))
        if not 0 < length <= 16000:
            raise ValueError("اندازهٔ درخواست معتبر نیست.")
        try:
            data = json.loads(self.rfile.read(length))
        except (UnicodeError, json.JSONDecodeError):
            raise ValueError("داده‌های درخواست معتبر نیستند.") from None
        if not isinstance(data, dict):
            raise ValueError("ساختار درخواست معتبر نیست.")
        return data

    def mutate(self):
        path = urlsplit(self.path).path.split("/")
        if len(path) not in (3, 4) or path[:2] != ["", "api"] or path[2] not in ("courses", "tasks"):
            self.send_json(404, {"error": "صفحه پیدا نشد."})
            return
        try:
            table = path[2]
            creating = self.command == "POST"
            if creating != (len(path) == 3):
                self.send_json(405, {"error": "این عملیات پشتیبانی نمی‌شود."})
                return
            item_id = None if creating else int(path[3])
            with closing(connect(self.server.database)) as db, db:
                if self.command == "DELETE":
                    updated = db.execute(f"DELETE FROM {table} WHERE id = ?", (item_id,))
                elif self.command == "PATCH":
                    if table != "tasks":
                        self.send_json(405, {"error": "این عملیات پشتیبانی نمی‌شود."})
                        return
                    done = self.read_data().get("done")
                    if type(done) is not bool:
                        raise ValueError("وضعیت انجام فعالیت معتبر نیست.")
                    updated = db.execute("UPDATE tasks SET done = ? WHERE id = ?", (done, item_id))
                else:
                    data = self.read_data()
                    fields = COURSE_FIELDS if table == "courses" else TASK_FIELDS
                    values = course_values(data) if table == "courses" else task_values(data, db)
                    if creating:
                        placeholders = ", ".join("?" for _ in fields)
                        updated = db.execute(
                            f"INSERT INTO {table} ({', '.join(fields)}) VALUES ({placeholders})", values
                        )
                        item_id = updated.lastrowid
                    else:
                        assignments = ", ".join(f"{field} = ?" for field in fields)
                        updated = db.execute(
                            f"UPDATE {table} SET {assignments} WHERE id = ?", (*values, item_id)
                        )
                found = updated.rowcount > 0
        except (ValueError, sqlite3.IntegrityError) as error:
            message = str(error) if isinstance(error, ValueError) else "درس انتخاب‌شده در دسترس نیست."
            self.send_json(400, {"error": message})
            return
        if found:
            self.send_json(201 if creating else 200, {"id": item_id})
        else:
            self.send_json(404, {"error": "این مورد قبلاً حذف شده است."})

    do_POST = do_PUT = do_PATCH = do_DELETE = mutate


def main():
    parser = argparse.ArgumentParser(description="Start the local Semester planner.")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--db", type=Path, default=ROOT / "semester.sqlite3")
    parser.add_argument("--demo", action="store_true", help="Add sample data to a new database.")
    parser.add_argument("--open", action="store_true", help="Open the planner in your default browser.")
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", args.port), PlannerHandler) as server:
        initialize(args.db, args.demo)
        server.database = args.db
        url = f"http://127.0.0.1:{server.server_port}"
        print(f"Semester is ready at {url}", flush=True)
        if args.open:
            Thread(target=webbrowser.open, args=(url,), daemon=True).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
