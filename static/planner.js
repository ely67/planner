"use strict";

const kinds = {
    Homework: "تکلیف", Exam: "امتحان", Project: "پروژه",
    Quiz: "آزمون کوتاه", Reading: "مطالعه", Other: "سایر",
};
const colors = {
    violet: "بنفش", green: "سبز", orange: "نارنجی",
    blue: "آبی", pink: "صورتی", gold: "طلایی",
};
const weekdays = ["ش", "ی", "د", "س", "چ", "پ", "ج"];
const numberFormatter = new Intl.NumberFormat("fa", { useGrouping: false });
const persianDateFormatter = new Intl.DateTimeFormat("fa-IR-u-ca-persian-nu-latn", {
    year: "numeric", month: "numeric", day: "numeric",
});
const state = {
    courses: [], tasks: [], filter: "open", selectedDay: new Date(),
    month: firstOfMonth(new Date()),
};
const view = document.querySelector("#view");
const editor = document.querySelector("#editor");
const confirmation = document.querySelector("#confirmation");
let edit;
let removal;
let toastTimer;

function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, char => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[char]);
}

function dateLabel(date, options) {
    return date.toLocaleDateString("fa-IR-u-ca-persian", options);
}

function faDigits(value) {
    return String(value).replace(/[0-9]/g, digit => numberFormatter.format(Number(digit)));
}

function asciiDigits(value) {
    return value.trim()
        .replace(/[۰-۹]/g, digit => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
        .replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
}

function persianDate(date) {
    const parts = persianDateFormatter.formatToParts(date);
    const value = key => Number(parts.find(part => part.type === key).value);
    return { year: value("year"), month: value("month"), day: value("day") };
}

function fromPersianDate(year, month, day) {
    // Nowruz falls around March 20. Use the browser's Persian calendar to find it.
    let newYear = new Date(year + 621, 2, 21);
    for (let i = 0; i < 4; i++) {
        const date = persianDate(newYear);
        if (date.year === year && date.month === 1 && date.day === 1) {
            const elapsed = month <= 7 ? (month - 1) * 31 : 186 + (month - 7) * 30;
            const result = atOffset(newYear, elapsed + day - 1);
            const check = persianDate(result);
            return check.year === year && check.month === month && check.day === day ? result : null;
        }
        newYear = atOffset(newYear, date.year < year ? 1 : -1);
    }
    return null;
}

function readDueDate(form) {
    const date = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(asciiDigits(form.due_date));
    const time = /^(\d{1,2}):([0-5]\d)$/.exec(asciiDigits(form.due_time));
    if (!date) throw new Error("تاریخ شمسی را به صورت سال/ماه/روز وارد کنید.");
    if (!time || Number(time[1]) > 23) throw new Error("ساعت را به صورت ساعت:دقیقه وارد کنید.");
    const due = fromPersianDate(...date.slice(1).map(Number));
    if (!due || due.getFullYear() > 9999) throw new Error("تاریخ شمسی معتبر نیست.");
    return `${dateKey(due)}T${time[1].padStart(2, "0")}:${time[2]}`;
}

function dateKey(date) {
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${date.getFullYear()}-${month}-${day}`;
}

function firstOfMonth(date) {
    return atOffset(date, 1 - persianDate(date).day);
}

function atOffset(date, days) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function courseById(id) {
    return state.courses.find(course => course.id === id);
}

function currentPage() {
    const [page, id] = location.hash.slice(1).split("/");
    if (page === "course") return { page, course: courseById(Number(id)) };
    return { page: ["calendar", "courses"].includes(page) ? page : "dashboard" };
}

async function request(path, method = "GET", data) {
    const response = await fetch("/api/" + path, {
        method,
        ...(data === undefined ? {} : {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(data),
        }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error);
    return payload;
}

async function refresh() {
    Object.assign(state, await request("planner"));
    showError("page-error", "");
    render();
}

function showError(id, message) {
    const element = document.getElementById(id);
    element.textContent = message;
    element.hidden = !message;
}

function notify(message) {
    const toast = document.querySelector("#toast");
    clearTimeout(toastTimer);
    toast.textContent = message;
    toast.hidden = false;
    toastTimer = setTimeout(() => { toast.hidden = true; }, 3500);
}

function courseDot(course) {
    const color = Object.hasOwn(colors, course?.color) ? course.color : "green";
    return `<span class="dot" style="--course-color:var(--${color})" aria-hidden="true"></span>`;
}

function taskRow(task) {
    const course = courseById(task.course_id);
    const title = escapeHtml(task.title);
    const date = new Date(task.due);
    const now = new Date();
    const today = dateKey(now) === dateKey(date);
    const overdue = !task.done && date < now;
    const status = overdue ? "late" : today && !task.done ? "today" : "";
    const day = today ? "امروز" : dateLabel(date, { month: "short", day: "numeric" });
    const time = date.toLocaleTimeString("fa-IR", { hour: "numeric", minute: "2-digit" });
    return `<div class="task ${task.done ? "done" : ""}">
        <input class="check" type="checkbox" data-task="${task.id}" aria-label="انجام‌شده: ${title}" ${task.done ? "checked" : ""}>
        <div>
            <button type="button" class="task-title" data-action="edit-task" data-id="${task.id}">${title}</button>
            <div class="task-meta">${courseDot(course)}<span><bdi>${escapeHtml(course?.name ?? "")}</bdi> · ${escapeHtml(kinds[task.kind] ?? task.kind)}</span></div>
        </div>
        <div class="task-due ${status}">${overdue ? "مهلت گذشته" : day}
            <time datetime="${escapeHtml(task.due)}">${overdue ? day + " · " : ""}${time}</time>
        </div>
        <button class="icon-button task-remove" type="button" data-action="delete-task" data-id="${task.id}" aria-label="حذف ${title}" title="حذف فعالیت">×</button>
    </div>`;
}

function taskList(tasks, emptyMessage) {
    return `<div class="task-list">${tasks.length ? tasks.map(taskRow).join("") : `<p class="empty">${emptyMessage}</p>`}</div>`;
}

function taskPanel(tasks, title) {
    const filters = [
        ["open", "در انتظار انجام", task => !task.done],
        ["exams", "امتحان‌ها", task => !task.done && task.kind === "Exam"],
        ["completed", "انجام‌شده", task => task.done],
        ["all", "همه", () => true],
    ];
    const active = filters.find(([id]) => id === state.filter);
    const results = tasks.filter(active[2]);
    return `<section class="panel">
        <div class="panel-header"><h2>${title}</h2></div>
        <div class="filters" aria-label="فیلتر فعالیت‌ها">
            ${filters.map(([id, label]) => `<button class="filter" type="button" data-action="filter" data-filter="${id}" aria-pressed="${state.filter === id}">${label}</button>`).join("")}
        </div>
        ${taskList(results, tasks.length ? "فعالیتی در این بخش نیست." : "هنوز فعالیتی ثبت نشده است. برای شروع، فعالیتی اضافه کنید.")}
    </section>`;
}

function renderCalendar(full = false) {
    const month = state.month;
    const localMonth = persianDate(month);
    const monthLabel = `${dateLabel(month, { month: "long" })} ${faDigits(localMonth.year)}`;
    const offset = (month.getDay() + 1) % 7;
    const today = dateKey(new Date());
    const selected = dateKey(state.selectedDay);
    const eventDays = new Set(state.tasks.map(task => task.due.slice(0, 10)));
    const days = Array.from({ length: 42 }, (_, index) => {
        const day = atOffset(month, index - offset);
        const key = dateKey(day);
        const local = persianDate(day);
        const classes = [
            "day", local.month !== localMonth.month ? "other-month" : "",
            key === today ? "today" : "", key === selected && full ? "selected" : "",
        ].join(" ");
        const hasEvents = eventDays.has(key);
        const label = dateLabel(day, { weekday: "long", month: "long", day: "numeric" });
        return `<button type="button" class="${classes}" data-action="select-day" data-date="${key}"
            aria-label="${label}${hasEvents ? "، دارای فعالیت" : ""}" ${key === today ? 'aria-current="date"' : ""}
            ${full ? `aria-pressed="${key === selected}"` : ""}>
            ${faDigits(local.day)}${hasEvents ? '<span class="dot" aria-hidden="true"></span>' : ""}
        </button>`;
    }).join("");
    return `<section class="panel calendar-panel ${full ? "full-calendar" : ""}">
        <div class="panel-header">
            <h2>${monthLabel}</h2>
            <div class="calendar-controls">
                <button type="button" class="icon-button" data-action="previous-month" aria-label="ماه قبل"><span dir="ltr">›</span></button>
                <button type="button" class="icon-button" data-action="next-month" aria-label="ماه بعد"><span dir="ltr">‹</span></button>
            </div>
        </div>
        <div class="calendar-grid">
            ${weekdays.map(day => `<div class="weekday">${day}</div>`).join("")}${days}
        </div>
        ${full ? "" : '<div class="calendar-footer"><span>نقطه یعنی فعالیت ثبت‌شده</span><a class="text-link" href="#calendar">تقویم کامل ←</a></div>'}
    </section>`;
}

function dashboard() {
    const now = new Date();
    const today = dateKey(now);
    const nextWeek = dateKey(atOffset(now, 7));
    const pending = state.tasks.filter(task => !task.done);
    const dueToday = pending.filter(task => task.due.startsWith(today)).length;
    const overdue = pending.filter(task => new Date(task.due) < now).length;
    const dueSoon = pending.filter(task => task.due.slice(0, 10) > today && task.due.slice(0, 10) <= nextWeek).length;
    const metrics = [
        ["◷", dueToday, "موعد امروز"],
        ["!", overdue, "مهلت گذشته"],
        ["↖", dueSoon, "۷ روز آینده"],
    ];
    const courseCount = state.courses.length;
    const courseLabel = `${faDigits(courseCount)} درس`;
    const taskLabel = `${faDigits(pending.length)} فعالیت در انتظار انجام`;
    return `<section class="hero">
        <div class="hero-content"><h1>ترم شما</h1><p>${courseLabel} · ${taskLabel}</p></div>
        <div class="hero-art" aria-hidden="true">
            ${Array.from({ length: 12 }, (_, index) => `<i style="--ring:${index}"></i>`).join("")}
        </div>
    </section>
    <div class="metrics">${metrics.map(([icon, count, label]) => `<div class="metric">
        <span class="metric-icon" aria-hidden="true">${icon}</span><div><strong>${faDigits(count)}</strong><small>${label}</small></div>
    </div>`).join("")}</div>
    <div class="dashboard-grid">${taskPanel(state.tasks, "فعالیت‌ها")}${renderCalendar()}</div>`;
}

function calendarPage() {
    const selected = dateKey(state.selectedDay);
    const tasks = state.tasks.filter(task => task.due.startsWith(selected));
    const label = dateLabel(state.selectedDay, { weekday: "long", month: "short", day: "numeric" });
    return `<div class="page-heading"><h1>تقویم</h1></div>
        <div class="schedule-grid">
            ${renderCalendar(true)}
            <section class="panel">
                <div class="panel-header"><h2>${label}</h2><button type="button" class="button secondary" data-action="add-task" data-date="${selected}">+ افزودن فعالیت</button></div>
                ${taskList(tasks, "برای این روز فعالیتی ثبت نشده است.")}
            </section>
        </div>`;
}

function coursesPage() {
    return `<div class="page-heading">
        <h1>درس‌ها</h1>
        <button type="button" class="button secondary" data-action="add-course">+ افزودن درس</button>
    </div>
    <div class="course-grid">${state.courses.length ? state.courses.map(course => {
        const pending = state.tasks.filter(task => task.course_id === course.id && !task.done).length;
        return `<article class="course-card"><p>${courseDot(course)} <bdi>${escapeHtml(course.code)}</bdi></p>
            <h2>${escapeHtml(course.name)}</h2>
            <p>${faDigits(pending)} فعالیت در انتظار انجام</p>
            <a class="text-link" href="#course/${course.id}" aria-label="مشاهدهٔ ${escapeHtml(course.name)}">مشاهدهٔ درس ←</a>
        </article>`;
    }).join("") : '<div class="panel"><p class="empty">برای شروع، اولین درس خود را اضافه کنید.</p></div>'}</div>`;
}

function coursePage(course) {
    if (!course) return coursesPage();
    return `<div class="page-heading">
        <div><h1>${escapeHtml(course.name)}</h1>
        ${course.code ? `<p>${courseDot(course)} <bdi>${escapeHtml(course.code)}</bdi></p>` : ""}</div>
        <div class="page-actions">
            <button type="button" class="button secondary" data-action="edit-course" data-id="${course.id}">ویرایش درس</button>
            <button type="button" class="button secondary" data-action="delete-course" data-id="${course.id}">حذف درس</button>
        </div>
    </div>
    ${taskPanel(state.tasks.filter(task => task.course_id === course.id), "فعالیت‌های درس")}`;
}

function render() {
    const { page, course } = currentPage();
    document.querySelector("#today-label").textContent = dateLabel(new Date(), {
        weekday: "long", month: "long", day: "numeric",
    });
    document.querySelectorAll("[data-nav]").forEach(link => {
        const active = link.dataset.nav === (page === "course" ? "courses" : page);
        if (active) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
    });
    document.querySelector("#sidebar-list").innerHTML = state.courses.map(item =>
        `<a class="course-link" href="#course/${item.id}" ${item.id === course?.id ? 'aria-current="page"' : ""}>
            ${courseDot(item)}<span dir="auto">${escapeHtml(item.name)}</span>
        </a>`
    ).join("") || '<p class="empty">هنوز درسی ثبت نشده است.</p>';
    const pages = { dashboard, calendar: calendarPage, courses: coursesPage, course: coursePage };
    view.innerHTML = pages[page](course);
}

function options(values, value) {
    return values.map(([id, label]) => `<option value="${escapeHtml(id)}" ${id === value ? "selected" : ""}>${escapeHtml(label)}</option>`).join("");
}

function openEditor(resource, item, day) {
    if (resource === "tasks" && !state.courses.length) {
        openEditor("courses");
        document.querySelector("#editor-title").textContent = "ابتدا یک درس اضافه کنید";
        return;
    }
    const courseMode = resource === "courses";
    const label = courseMode ? "درس" : "فعالیت";
    edit = { resource, item, label };
    document.querySelector("#editor-title").textContent = `${item ? "ویرایش" : "افزودن"} ${label}`;
    const course = currentPage().course;
    const colorKeys = Object.keys(colors);
    const due = item?.due ?? (day ?? dateKey(new Date())) + "T17:00";
    const localDue = persianDate(new Date(due));
    const date = [localDue.year, localDue.month, localDue.day].map(value => String(value).padStart(2, "0")).join("/");
    document.querySelector("#form-fields").innerHTML = courseMode ? `
        <label>نام درس<input name="name" dir="auto" required maxlength="80" value="${escapeHtml(item?.name ?? "")}"></label>
        <label>کد درس<input name="code" dir="auto" maxlength="18" value="${escapeHtml(item?.code ?? "")}"></label>
        <label>رنگ<select name="color">${options(Object.entries(colors), item?.color ?? colorKeys[state.courses.length % colorKeys.length])}</select></label>
    ` : `
        <label>عنوان فعالیت<input name="title" dir="auto" required maxlength="100" value="${escapeHtml(item?.title ?? "")}"></label>
        <label>درس<select name="course_id" required>${options(state.courses.map(item => [item.id, item.name]), item?.course_id ?? course?.id)}</select></label>
        <label>نوع فعالیت<select name="kind">${options(Object.entries(kinds), item?.kind ?? "Homework")}</select></label>
        <div class="date-fields">
            <label>تاریخ شمسی <small>سال/ماه/روز</small><input name="due_date" dir="ltr" required maxlength="10" value="${faDigits(date)}"></label>
            <label>ساعت <small>۲۴ ساعته</small><input name="due_time" dir="ltr" required maxlength="5" value="${faDigits(due.slice(11))}"></label>
        </div>
        <label>یادداشت<textarea name="notes" dir="auto" rows="3" maxlength="1000">${escapeHtml(item?.notes ?? "")}</textarea></label>
    `;
    showError("form-error", "");
    editor.showModal();
    editor.querySelector("input").focus();
}

function confirmRemoval(resource, item) {
    const courseMode = resource === "courses";
    removal = { resource, item, courseMode };
    document.querySelector("#delete-title").textContent = courseMode ? "این درس حذف شود؟" : "این فعالیت حذف شود؟";
    document.querySelector("#delete-description").textContent = courseMode
        ? `درس «${item.name}» و همهٔ فعالیت‌های آن حذف می‌شوند.`
        : `فعالیت «${item.title}» از برنامه حذف می‌شود.`;
    showError("delete-error", "");
    confirmation.showModal();
}

document.addEventListener("click", event => {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const { action, id, date, filter } = button.dataset;
    const task = () => state.tasks.find(item => item.id === Number(id));
    const actions = {
        "add-task": () => openEditor("tasks", undefined, date),
        "add-course": () => openEditor("courses"),
        "edit-task": () => openEditor("tasks", task()),
        "edit-course": () => openEditor("courses", courseById(Number(id))),
        "delete-task": () => confirmRemoval("tasks", task()),
        "delete-course": () => confirmRemoval("courses", courseById(Number(id))),
        "close-editor": () => editor.close(),
        "close-confirmation": () => confirmation.close(),
        filter: () => {
            state.filter = filter;
            render();
            view.querySelector(`[data-filter="${filter}"]`).focus();
        },
        "select-day": () => {
            state.selectedDay = new Date(date + "T00:00");
            state.month = firstOfMonth(state.selectedDay);
            const alreadyOnCalendar = currentPage().page === "calendar";
            if (!alreadyOnCalendar) location.hash = "calendar";
            else {
                render();
                view.querySelector(`[data-date="${date}"]`).focus();
            }
        },
    };
    if (action === "previous-month" || action === "next-month") {
        state.month = firstOfMonth(atOffset(state.month, action === "previous-month" ? -1 : 32));
        render();
        view.querySelector(`[data-action="${action}"]`).focus();
    } else {
        actions[action]?.();
    }
});

document.querySelector("#editor-form").addEventListener("submit", async event => {
    event.preventDefault();
    const { resource, item, label } = edit;
    const data = Object.fromEntries(new FormData(event.currentTarget));
    const button = event.submitter;
    button.disabled = true;
    try {
        if (resource === "tasks") {
            data.course_id = Number(data.course_id);
            data.due = readDueDate(data);
            delete data.due_date;
            delete data.due_time;
            data.done = Boolean(item?.done);
        }
        await request(item ? `${resource}/${item.id}` : resource, item ? "PUT" : "POST", data);
        editor.close();
        notify(`${label} ذخیره شد.`);
        await refresh();
    } catch (error) {
        showError(editor.open ? "form-error" : "page-error", error.message);
    } finally {
        button.disabled = false;
    }
});

document.querySelector("#delete-form").addEventListener("submit", async event => {
    event.preventDefault();
    const { resource, item, courseMode } = removal;
    const button = event.submitter;
    button.disabled = true;
    try {
        await request(`${resource}/${item.id}`, "DELETE");
        confirmation.close();
        if (courseMode) location.hash = "courses";
        notify(courseMode ? "درس حذف شد." : "فعالیت حذف شد.");
        await refresh();
    } catch (error) {
        showError(confirmation.open ? "delete-error" : "page-error", error.message);
    } finally {
        button.disabled = false;
    }
});

document.addEventListener("change", async event => {
    const checkbox = event.target.closest("input[data-task]");
    if (!checkbox) return;
    const id = Number(checkbox.dataset.task);
    const wasDone = !checkbox.checked;
    checkbox.disabled = true;
    try {
        await request(`tasks/${id}`, "PATCH", { done: checkbox.checked });
        notify(checkbox.checked ? "فعالیت انجام شد." : "فعالیت دوباره باز شد.");
        await refresh();
        const replacement = view.querySelector(`[data-task="${id}"]`) ?? view.querySelector('[data-filter][aria-pressed="true"]');
        replacement?.focus();
    } catch (error) {
        checkbox.checked = wasDone;
        showError("page-error", error.message);
    } finally {
        checkbox.disabled = false;
    }
});

window.addEventListener("hashchange", () => {
    state.filter = "open";
    render();
});

refresh().catch(() => showError("page-error", "بارگیری برنامه ممکن نبود. صفحه را دوباره باز کنید."));
