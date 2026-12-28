//! Pilot's eyes and hands on Windows (spec 0039). What is in a window comes from UI Automation, all of it in one call.
use std::cell::RefCell;
use std::io::Read;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::sync::atomic::{AtomicI32, AtomicU32, Ordering::Relaxed};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use windows::core::{Interface, BOOL, HSTRING, PWSTR};
use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::{
    GetCurrentThreadId, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::System::Variant::VARIANT;
use windows::Win32::UI::Accessibility::*;
use windows::Win32::UI::HiDpi::{SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
use windows::Win32::UI::Shell::{
    BHID_EnumItems, IEnumShellItems, IShellItem, SHCreateItemFromParsingName, ShellExecuteW, SIGDN_NORMALDISPLAY,
    SIGDN_PARENTRELATIVEPARSING,
};
use windows::Win32::UI::WindowsAndMessaging::*;

use super::eyes::{fold, private, Control, Frame, Rect, Scene, CONTROLS_MAX};
use super::{reflex, Ctl, World};
use crate::pc::deck::{self, Hands, Input};

struct Uia {
    auto: IUIAutomation,
    visible: IUIAutomationCondition,
    cache: IUIAutomationCacheRequest,
}

thread_local! {
    static UIA: RefCell<Option<Uia>> = const { RefCell::new(None) };
}

fn uia<T>(f: impl FnOnce(&Uia) -> windows::core::Result<T>) -> Result<T, String> {
    UIA.with(|u| {
        let mut u = u.borrow_mut();
        if u.is_none() {
            *u = Some(unsafe { start() }.map_err(|_| "Windows won’t list what is on the screen".to_owned())?);
        }
        f(u.as_ref().unwrap()).map_err(|_| "This window didn’t answer".into())
    })
}

unsafe fn start() -> windows::core::Result<Uia> {
    // real pixels, on every screen, whatever its scaling
    SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    let auto: IUIAutomation = CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER)?;
    if let Ok(a) = auto.cast::<IUIAutomation2>() {
        // a program that hangs must not hang Pilot
        let _ = a.SetConnectionTimeout(2000);
        let _ = a.SetTransactionTimeout(4000);
    }
    let on = auto.CreatePropertyCondition(UIA_IsOffscreenPropertyId, &VARIANT::from(false))?;
    let visible = auto.CreateAndCondition(&auto.ControlViewCondition()?, &on)?;
    let cache = auto.CreateCacheRequest()?;
    for p in [
        UIA_NamePropertyId,
        UIA_ControlTypePropertyId,
        UIA_BoundingRectanglePropertyId,
        UIA_IsEnabledPropertyId,
        UIA_HasKeyboardFocusPropertyId,
        UIA_IsKeyboardFocusablePropertyId,
        UIA_IsPasswordPropertyId,
        UIA_ValueValuePropertyId,
        UIA_ToggleToggleStatePropertyId,
        UIA_SelectionItemIsSelectedPropertyId,
    ] {
        cache.AddProperty(p)?;
    }
    Ok(Uia { auto, visible, cache })
}

fn role(t: UIA_CONTROLTYPE_ID, name: &str, focusable: bool) -> Option<&'static str> {
    #[allow(non_upper_case_globals)]
    Some(match t {
        UIA_ButtonControlTypeId | UIA_SplitButtonControlTypeId => "button",
        UIA_HyperlinkControlTypeId => "link",
        UIA_EditControlTypeId => "edit",
        UIA_CheckBoxControlTypeId => "checkbox",
        UIA_RadioButtonControlTypeId => "radio",
        UIA_ComboBoxControlTypeId => "combobox",
        UIA_ListItemControlTypeId | UIA_DataItemControlTypeId => "item",
        UIA_TreeItemControlTypeId => "treeitem",
        UIA_MenuItemControlTypeId => "menuitem",
        UIA_TabItemControlTypeId => "tab",
        UIA_SliderControlTypeId | UIA_SpinnerControlTypeId => "slider",
        UIA_HeaderItemControlTypeId => "header",
        UIA_DocumentControlTypeId => "document",
        UIA_TextControlTypeId if !name.trim().is_empty() => "text",
        UIA_ImageControlTypeId if !name.trim().is_empty() => "image",
        UIA_CustomControlTypeId | UIA_GroupControlTypeId | UIA_PaneControlTypeId
            if focusable && !name.trim().is_empty() =>
        {
            "group"
        }
        _ => return None,
    })
}

unsafe fn flag(e: &IUIAutomationElement, p: UIA_PROPERTY_ID) -> bool {
    e.GetCachedPropertyValueEx(p, true)
        .ok()
        .and_then(|v| bool::try_from(&v).ok())
        .unwrap_or(false)
}

/// How long one look may take; what was found by then counts, and the rest is "more".
const LOOK_MAX: Duration = Duration::from_millis(1200);

/// Walks the window from the top, as it reads. Whatever lies outside it is not entered: a chat lists its whole past as
/// "visible" (11,000 controls, 5 seconds), of which a few hundred can be seen.
unsafe fn controls(u: &Uia, w: HWND, within: Rect, out: &mut Vec<Control>) -> windows::core::Result<bool> {
    let until = Instant::now() + LOOK_MAX;
    let kids = |e: &IUIAutomationElement| -> windows::core::Result<Vec<IUIAutomationElement>> {
        let a = e.FindAllBuildCache(TreeScope_Children, &u.visible, &u.cache)?;
        (0..a.Length()?).rev().map(|i| a.GetElement(i)).collect()
    };
    let mut todo = kids(&u.auto.ElementFromHandle(w)?)?;
    while let Some(e) = todo.pop() {
        if out.len() >= CONTROLS_MAX || Instant::now() > until {
            return Ok(true);
        }
        let r = e.CachedBoundingRectangle().unwrap_or_default();
        let mut rect = Rect {
            x: r.left,
            y: r.top,
            w: r.right - r.left,
            h: r.bottom - r.top,
        };
        let placed = rect.w > 0 && rect.h > 0; // a container may have no size of its own
                                               // only the part inside the window can be hit
        let (x2, y2) = (
            (rect.x + rect.w).min(within.x + within.w),
            (rect.y + rect.h).min(within.y + within.h),
        );
        (rect.x, rect.y) = (rect.x.max(within.x), rect.y.max(within.y));
        (rect.w, rect.h) = (x2 - rect.x, y2 - rect.y);
        let seen = rect.w >= 3 && rect.h >= 3;
        if placed && !seen {
            continue;
        }
        let kind = e.CachedControlType().unwrap_or_default();
        #[allow(non_upper_case_globals)]
        let whole = matches!(
            kind,
            UIA_ButtonControlTypeId
                | UIA_HyperlinkControlTypeId
                | UIA_CheckBoxControlTypeId
                | UIA_RadioButtonControlTypeId
                | UIA_TextControlTypeId
                | UIA_ImageControlTypeId
        ) && e.CachedName().is_ok_and(|n| !n.is_empty());
        if !whole {
            todo.extend(kids(&e).unwrap_or_default());
        }
        if !seen {
            continue;
        }
        let name = e.CachedName().map(|n| n.to_string()).unwrap_or_default();
        let Some(role) = role(kind, &name, e.CachedIsKeyboardFocusable().is_ok_and(|b| b.as_bool())) else {
            continue;
        };
        // a button's own label, said twice
        if role == "text"
            && out.last().is_some_and(|l| {
                l.name == name || (l.role != "text" && l.rect.holds(rect.mid()) && l.name.contains(&name))
            })
        {
            continue;
        }
        let secret = e.CachedIsPassword().is_ok_and(|b| b.as_bool());
        let mut value = String::new();
        if !secret {
            if let Ok(v) = e.GetCachedPropertyValueEx(UIA_ValueValuePropertyId, true) {
                value = windows::core::BSTR::try_from(&v)
                    .map(|s| s.to_string())
                    .unwrap_or_default();
            }
            if value.len() > 4000 {
                value = value.chars().take(1000).collect();
            }
            if matches!(role, "checkbox" | "button") {
                if let Some(on) = e
                    .GetCachedPropertyValueEx(UIA_ToggleToggleStatePropertyId, true)
                    .ok()
                    .and_then(|v| i32::try_from(&v).ok())
                {
                    value = if on == 1 { "on" } else { "off" }.into();
                }
            }
            if matches!(role, "tab" | "radio" | "item" | "treeitem") && flag(&e, UIA_SelectionItemIsSelectedPropertyId)
            {
                value = "selected".into();
            }
        }
        out.push(Control {
            id: out.len() as u32 + 1,
            role,
            name,
            value,
            rect,
            enabled: e.CachedIsEnabled().is_ok_and(|b| b.as_bool()),
            focused: e.CachedHasKeyboardFocus().is_ok_and(|b| b.as_bool()),
            secret,
        });
    }
    Ok(false)
}

// ------------------------------------------------------------------ windows

fn title(w: HWND) -> String {
    let mut b = [0u16; 512];
    let n = unsafe { GetWindowTextW(w, &mut b) };
    String::from_utf16_lossy(&b[..n.max(0) as usize])
}
fn class(w: HWND) -> String {
    let mut b = [0u16; 128];
    let n = unsafe { GetClassNameW(w, &mut b) };
    String::from_utf16_lossy(&b[..n.max(0) as usize])
}
fn pid(w: HWND) -> u32 {
    let mut p = 0;
    unsafe { GetWindowThreadProcessId(w, Some(&mut p)) };
    p
}
fn program(w: HWND) -> String {
    unsafe {
        let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid(w)) else {
            return String::new();
        };
        let mut b = [0u16; 1024];
        let mut n = b.len() as u32;
        let ok = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(b.as_mut_ptr()), &mut n).is_ok();
        let _ = CloseHandle(h);
        let path = String::from_utf16_lossy(&b[..if ok { n as usize } else { 0 }]);
        path.rsplit('\\').next().unwrap_or("").to_owned()
    }
}
fn bounds(w: HWND) -> Rect {
    let mut r = RECT::default();
    unsafe {
        // without the invisible border
        let got = DwmGetWindowAttribute(
            w,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            (&raw mut r).cast(),
            size_of::<RECT>() as u32,
        );
        if got.is_err() {
            let _ = GetWindowRect(w, &mut r);
        }
    }
    Rect {
        x: r.left,
        y: r.top,
        w: r.right - r.left,
        h: r.bottom - r.top,
    }
}
fn hidden(w: HWND) -> bool {
    let mut c = 0u32;
    unsafe {
        !IsWindowVisible(w).as_bool()
            || (DwmGetWindowAttribute(w, DWMWA_CLOAKED, (&raw mut c).cast(), 4).is_ok() && c != 0)
    }
}

unsafe extern "system" fn add(w: HWND, l: LPARAM) -> BOOL {
    (*(l.0 as *mut Vec<HWND>)).push(w);
    true.into()
}
/// Every visible top window, the front one first.
fn tops() -> Vec<HWND> {
    let mut all: Vec<HWND> = vec![];
    unsafe {
        let _ = EnumWindows(Some(add), LPARAM(&raw mut all as isize));
    }
    all.retain(|w| !hidden(*w));
    all
}
/// Windows a person would name: with a title, of other programs than ORVYN.
fn named(all: &[HWND]) -> Vec<HWND> {
    let me = std::process::id();
    all.iter()
        .copied()
        .filter(|w| {
            pid(*w) != me
                && !title(*w).is_empty()
                && !matches!(class(*w).as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd")
        })
        .collect()
}

fn raise(w: HWND) -> bool {
    unsafe {
        if IsIconic(w).as_bool() {
            let _ = ShowWindow(w, SW_RESTORE);
        }
        if GetForegroundWindow() == w || SetForegroundWindow(w).as_bool() {
            return true;
        }
        // Windows lets only the program of the last key press do this; an unassigned key is one
        let _ = deck::nudge();
        SetForegroundWindow(w).as_bool()
    }
}

/// The window in front; when that is ORVYN's own, the one behind it is brought forward.
fn front() -> Option<HWND> {
    let w = unsafe { GetForegroundWindow() };
    if !w.is_invalid() && pid(w) != std::process::id() {
        return Some(w);
    }
    let next = named(&tops())
        .into_iter()
        .find(|w| unsafe { !IsIconic(*w).as_bool() })?;
    raise(next);
    Some(next)
}

// ------------------------------------------------------------------ the world

type Apps = Vec<(String, String)>;

#[derive(Default)]
pub struct Windows {
    /// name and id of what the Start menu lists
    apps: Mutex<Option<(Instant, Apps)>>,
}

impl Windows {
    fn list(&self) -> Vec<(String, String)> {
        let mut a = self.apps.lock().unwrap();
        if a.as_ref().is_none_or(|(at, _)| at.elapsed() > Duration::from_secs(300)) {
            // at a busy moment Windows gives none: the old list is better, and the next wish asks again
            for _ in 0..3 {
                if let Some(l) = uia(|_| unsafe { installed() }).ok().filter(|l| !l.is_empty()) {
                    *a = Some((Instant::now(), l));
                    break;
                }
                std::thread::sleep(Duration::from_millis(150));
            }
        }
        a.as_ref().map(|x| x.1.clone()).unwrap_or_default()
    }
    /// So the first wish needn't wait for the list.
    pub fn warm(self: &Arc<Self>) {
        let me = self.clone();
        std::thread::spawn(move || drop(me.list()));
    }
}

unsafe fn installed() -> windows::core::Result<Vec<(String, String)>> {
    let dir: IShellItem = SHCreateItemFromParsingName(&HSTRING::from("shell:AppsFolder"), None)?;
    let items: IEnumShellItems = dir.BindToHandler(None, &BHID_EnumItems)?;
    let text = |p: PWSTR| {
        let s = p.to_string().unwrap_or_default();
        CoTaskMemFree(Some(p.0.cast()));
        s
    };
    let mut out = vec![];
    loop {
        let mut one = [None];
        if items.Next(&mut one, None).is_err() {
            break;
        }
        let Some(i) = one[0].take() else { break };
        if let (Ok(n), Ok(id)) = (
            i.GetDisplayName(SIGDN_NORMALDISPLAY),
            i.GetDisplayName(SIGDN_PARENTRELATIVEPARSING),
        ) {
            out.push((text(n), text(id)));
        }
    }
    Ok(out)
}

fn shell(what: &str) -> Result<(), String> {
    let r = unsafe {
        ShellExecuteW(
            None,
            &HSTRING::from("open"),
            &HSTRING::from(what),
            None,
            None,
            SW_SHOWNORMAL,
        )
    };
    if r.0 as isize > 32 {
        Ok(())
    } else {
        Err(format!("Windows couldn’t open “{}”", super::plan::short(what, 80)))
    }
}

/// Opens it and sees it to the front. Windows leaves the window of a program that a phone started behind the others, and
/// what is typed next must not land in whatever was in front before.
fn come(what: &str, name: &str, stopped: &dyn Fn() -> bool) -> Result<(), String> {
    let there = named(&tops());
    let was = unsafe { GetForegroundWindow() };
    let titles: Vec<String> = there.iter().map(|w| title(*w)).collect();
    shell(what)?;
    let from = Instant::now();
    while from.elapsed() < Duration::from_secs(12) && !stopped() {
        std::thread::sleep(Duration::from_millis(40));
        let now = named(&tops());
        let w = unsafe { GetForegroundWindow() };
        // another one came to the front by itself, or the one there took up what was opened, as a browser does with a page
        let took = |w: &HWND| {
            there
                .iter()
                .position(|o| o == w)
                .is_some_and(|i| titles[i] != title(*w))
        };
        if now.contains(&w) && (w != was || took(&w)) {
            return Ok(());
        }
        let new = now.iter().find(|w| !there.contains(w));
        // it was open already: Windows only makes its button blink
        let known = || {
            let late = from.elapsed() > Duration::from_millis(700);
            let is = |w: &&HWND| took(w) || (!name.is_empty() && fold(&title(**w)).contains(&fold(name)));
            now.iter().find(is).filter(|_| late)
        };
        if let Some(w) = new.or_else(known) {
            let _ = raise(*w);
            std::thread::sleep(Duration::from_millis(60));
            if unsafe { GetForegroundWindow() } == *w {
                return Ok(()); // Windows says yes at times and does not do it
            }
        }
    }
    Err("It was opened, but its window did not come to the front".into())
}

/// The size a picture is sent at: what every model reads without shrinking it again.
fn fitted(w: i32, h: i32) -> (u32, u32) {
    let (w, h) = (f64::from(w.max(1)), f64::from(h.max(1)));
    let mut f = (1456.0 / w.max(h)).min(1.0);
    loop {
        let (a, b) = ((w * f).round().max(1.0), (h * f).round().max(1.0));
        if (a / 28.0).ceil() * (b / 28.0).ceil() <= 1560.0 {
            return (a as u32, b as u32);
        }
        f *= 0.98;
    }
}

const RUN_MAX: Duration = Duration::from_secs(5 * 60);

impl World for Windows {
    fn look(&self) -> Result<Scene, String> {
        uia(|_| Ok(()))?; // real pixels from here on
        let w = front().ok_or("No window is open, or the PC is locked")?;
        let all = tops();
        let mut s = Scene {
            title: title(w),
            program: program(w),
            ..Scene::default()
        };
        s.others = named(&all)
            .into_iter()
            .filter(|o| *o != w)
            .map(title)
            .filter(|t| !private("", t))
            .collect();
        s.others.dedup();
        if private(&s.program, &s.title) {
            s.private = true;
            return Ok(s);
        }
        let own = pid(w);
        // its open menus and lists are windows of their own
        let mut from: Vec<HWND> = all
            .iter()
            .copied()
            .filter(|o| {
                *o != w
                    && pid(*o) == own
                    && (class(*o) == "#32768"
                        || (title(*o).is_empty() && unsafe { GetWindow(*o, GW_OWNER) }.is_ok_and(|x| x == w)))
            })
            .take(4)
            .collect();
        from.push(w);
        s.cut = uia(|u| {
            let mut cut = false;
            for (n, x) in from.iter().enumerate() {
                match unsafe { controls(u, *x, bounds(*x), &mut s.controls) } {
                    Ok(c) => cut |= c,
                    Err(e) if n + 1 == from.len() => return Err(e),
                    Err(_) => {}
                }
            }
            Ok(cut)
        })?;
        s.waking = class(w).starts_with("Chrome_WidgetWin") && !s.controls.iter().any(|c| c.role == "document");
        Ok(s)
    }

    fn picture(&self) -> Result<(Vec<u8>, Frame), String> {
        uia(|_| Ok(()))?;
        let w = front().ok_or("No window is open, or the PC is locked")?;
        if private(&program(w), &title(w)) {
            return Err("That window is private".into());
        }
        let r = bounds(w);
        let (pw, ph) = fitted(r.w, r.h);
        let jpg = deck::shot_of((r.x, r.y, r.w, r.h), (pw, ph), 75).ok_or("The screen can’t be seen now")?;
        Ok((jpg, Frame { of: r, w: pw, h: ph }))
    }

    fn part(&self, (x, y): (i32, i32)) -> (f64, f64) {
        let m = |i| unsafe { GetSystemMetrics(i) };
        let f = |v: i32, from: i32, size: i32| (f64::from(v - from) + 0.5) / f64::from(size.max(1));
        (
            f(x, m(SM_XVIRTUALSCREEN), m(SM_CXVIRTUALSCREEN)),
            f(y, m(SM_YVIRTUALSCREEN), m(SM_CYVIRTUALSCREEN)),
        )
    }

    fn input(&self, i: &Input) -> Result<(), String> {
        deck::Windows.input(i)
    }

    fn apps(&self) -> Vec<String> {
        self.list().into_iter().map(|a| a.0).collect()
    }

    fn open(&self, what: &str, stopped: &dyn Fn() -> bool) -> Result<(), String> {
        let what = what.trim().trim_matches('"');
        if what.contains("://") {
            return come(&deck::web_link(what)?, "", stopped);
        }
        if super::plan::settings_page(what) {
            return come(what, "Settings", stopped);
        }
        let list = self.list();
        let names: Vec<String> = list.iter().map(|a| a.0.clone()).collect();
        if let Some(n) = reflex::app(what, &names) {
            let id = &list.iter().find(|a| a.0 == *n).expect("from this list").1;
            return come(&format!("shell:AppsFolder\\{id}"), n, stopped);
        }
        let p = Path::new(what);
        if p.is_absolute() && p.exists() {
            let name = p.file_name().unwrap_or_default().to_string_lossy().into_owned();
            return come(what, &name, stopped);
        }
        let f = fold(what);
        let near: Vec<_> = names.iter().filter(|n| fold(n).contains(&f)).take(5).cloned().collect();
        Err(if near.is_empty() {
            format!("There is no app or file “{what}” on this PC")
        } else {
            format!("Which one: {}?", near.join(", "))
        })
    }

    fn quiet(&self) -> Option<Duration> {
        crate::watch::quiet()
    }

    fn focus(&self, t: &str) -> Result<(), String> {
        let want = fold(t);
        let w = named(&tops())
            .into_iter()
            .find(|w| !want.is_empty() && fold(&title(*w)).contains(&want))
            .ok_or_else(|| format!("No window is called “{t}”"))?;
        if raise(w) {
            Ok(())
        } else {
            Err("Windows didn’t let it come to the front".into())
        }
    }

    fn run(&self, line: &str, stopped: &dyn Fn() -> bool) -> Result<String, String> {
        const NO_WINDOW: u32 = 0x0800_0000;
        let mut c = std::process::Command::new("powershell.exe")
            .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"])
            .arg(format!("[Console]::OutputEncoding=[Text.Encoding]::UTF8; {line}"))
            .current_dir(deck::home())
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .creation_flags(NO_WINDOW)
            .spawn()
            .map_err(|_| "PowerShell didn’t start".to_owned())?;
        fn all(r: impl Read + Send + 'static) -> std::thread::JoinHandle<String> {
            std::thread::spawn(move || {
                let mut b = vec![];
                let _ = r.take(4 << 20).read_to_end(&mut b);
                String::from_utf8_lossy(&b).into_owned()
            })
        }
        let (out, err) = (all(c.stdout.take().unwrap()), all(c.stderr.take().unwrap()));
        let until = Instant::now() + RUN_MAX;
        let code = loop {
            if let Ok(Some(s)) = c.try_wait() {
                break s.code().unwrap_or(-1);
            }
            let late = Instant::now() > until;
            if late || stopped() {
                // and what it started
                let _ = std::process::Command::new("taskkill")
                    .args(["/T", "/F", "/PID", &c.id().to_string()])
                    .creation_flags(NO_WINDOW)
                    .output();
                let _ = c.wait();
                return Err(if late {
                    "It took more than 5 minutes and was ended"
                } else {
                    "Stopped"
                }
                .into());
            }
            std::thread::sleep(Duration::from_millis(20));
        };
        let (out, err) = (out.join().unwrap_or_default(), err.join().unwrap_or_default());
        let mut t = out.trim_end().to_owned();
        if !err.trim().is_empty() {
            t += &format!("\n(errors)\n{}", err.trim());
        }
        let n = t.chars().count();
        if n > 6000 {
            let (a, b): (String, String) = (t.chars().take(2500).collect(), t.chars().skip(n - 3300).collect());
            t = format!("{a}\n… {} characters left out …\n{b}", n - 5800);
        }
        Ok(format!("(exit code {code})\n{t}"))
    }

    fn volume(&self, to: u8) -> Result<(), String> {
        deck::Windows.set_sound(Some(to), Some(false))
    }

    fn watch(&self, ctl: Arc<Ctl>) -> Box<dyn std::any::Any> {
        Box::new(Watch::start(ctl))
    }
}

// ------------------------------------------------------------------ my own hand on the mouse

static WATCHED: Mutex<Option<Arc<Ctl>>> = Mutex::new(None);
static MOVED: AtomicI32 = AtomicI32::new(0);
/// when that began; a sensor that trembles all day is not a hand either
static SINCE: AtomicU32 = AtomicU32::new(0);

fn touched(esc: bool) {
    if let Some(c) = WATCHED.lock().unwrap().as_ref() {
        c.touched(esc);
    }
}

unsafe extern "system" fn on_key(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
    if code >= 0 && matches!(w.0 as u32, WM_KEYDOWN | WM_SYSKEYDOWN) {
        let k = &*(l.0 as *const KBDLLHOOKSTRUCT);
        if !k.flags.contains(LLKHF_INJECTED) {
            touched(k.vkCode == 0x1B); // only whether it is Esc
        }
    }
    CallNextHookEx(None, code, w, l)
}

unsafe extern "system" fn on_mouse(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
    if code >= 0 {
        let m = &*(l.0 as *const MSLLHOOKSTRUCT);
        if m.flags & LLMHF_INJECTED == 0 {
            let mut far = true; // a button or the wheel
            if w.0 as u32 == WM_MOUSEMOVE {
                let mut p = POINT::default();
                let _ = GetCursorPos(&mut p);
                let d = (m.pt.x - p.x).abs() + (m.pt.y - p.y).abs();
                // a bumped table is not a hand
                if m.time.wrapping_sub(SINCE.load(Relaxed)) > 500 {
                    SINCE.store(m.time, Relaxed);
                    MOVED.store(0, Relaxed);
                }
                far = MOVED.fetch_add(d, Relaxed) + d > 60;
            }
            if far {
                MOVED.store(0, Relaxed);
                touched(false);
            }
        }
    }
    CallNextHookEx(None, code, w, l)
}

struct Watch(Option<(u32, std::thread::JoinHandle<()>)>);
impl Watch {
    fn start(ctl: Arc<Ctl>) -> Self {
        *WATCHED.lock().unwrap() = Some(ctl);
        MOVED.store(0, Relaxed);
        let (ready, wait) = std::sync::mpsc::channel();
        let t = std::thread::spawn(move || unsafe {
            let here = GetModuleHandleW(None).ok().map(Into::into);
            let hooks = [
                SetWindowsHookExW(WH_KEYBOARD_LL, Some(on_key), here, 0),
                SetWindowsHookExW(WH_MOUSE_LL, Some(on_mouse), here, 0),
            ];
            let mut m = MSG::default();
            let _ = PeekMessageW(&mut m, None, 0, 0, PM_NOREMOVE); // makes this thread's queue
            let _ = ready.send(GetCurrentThreadId());
            while GetMessageW(&mut m, None, 0, 0).0 > 0 {}
            for h in hooks.into_iter().flatten() {
                let _ = UnhookWindowsHookEx(h);
            }
        });
        Self(wait.recv().ok().map(|id| (id, t)))
    }
}
impl Drop for Watch {
    fn drop(&mut self) {
        *WATCHED.lock().unwrap() = None;
        if let Some((id, t)) = self.0.take() {
            unsafe {
                let _ = PostThreadMessageW(id, WM_QUIT, WPARAM(0), LPARAM(0));
            }
            let _ = t.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pictures_fit_every_model() {
        for (w, h) in [
            (1920, 1080),
            (2560, 1440),
            (1080, 1920),
            (800, 600),
            (3840, 1080),
            (1, 1),
        ] {
            let (a, b) = fitted(w, h);
            assert!(
                a.div_ceil(28) * b.div_ceil(28) <= 1560 && a.max(b) <= 1456,
                "{w}x{h}: {a}x{b}"
            );
        }
        assert_eq!(fitted(800, 600), (800, 600));
    }

    #[test]
    fn a_command_answers_with_its_output_and_can_be_stopped() {
        let w = Windows::default();
        let o = w.run("echo héllo", &|| false).unwrap();
        assert!(o.contains("exit code 0") && o.contains("héllo"), "{o}");
        let t = Instant::now();
        assert_eq!(w.run("Start-Sleep 20", &|| true), Err("Stopped".into()));
        assert!(t.elapsed() < Duration::from_secs(5));
    }

    /// Looks at the real screen; touches nothing. A machine without a desktop (CI) has none.
    #[test]
    fn sees_the_real_window() {
        let w = Windows::default();
        assert!(!w.apps().is_empty());
        assert!(w.open("no such app at all", &|| false).is_err());
        let t = Instant::now();
        if let Ok(s) = w.look() {
            // counts only: what is on my screen stays off the test's output
            println!("{} controls in {:?}, cut: {}", s.controls.len(), t.elapsed(), s.cut);
        }
    }

    /// Where a look's time goes, on every open window: `cargo test --lib measures -- --ignored --nocapture`.
    #[test]
    #[ignore = "a measurement, for a real desktop"]
    fn measures_a_look() {
        let _ = uia(|_| Ok(()));
        let start = Instant::now();
        for w in named(&tops())
            .into_iter()
            .filter(|w| unsafe { !IsIconic(*w).as_bool() })
            .take(6)
        {
            if private(&program(w), &title(w)) {
                continue;
            }
            for round in 0..3 {
                if start.elapsed() > Duration::from_secs(50) {
                    return;
                }
                let _ = uia(|u| unsafe {
                    let t = Instant::now();
                    let mut v = vec![];
                    let cut = controls(u, w, bounds(w), &mut v)?;
                    let kinds = v.iter().fold(std::collections::BTreeMap::new(), |mut m, c| {
                        *m.entry(c.role).or_insert(0) += 1;
                        m
                    });
                    println!(
                        "{} #{round}: {} {:?} cut {cut} {kinds:?}",
                        program(w),
                        v.len(),
                        t.elapsed()
                    );
                    Ok(())
                });
            }
        }
    }

    /// The real mouse and keys, on a window made for it. It takes the mouse for a second:
    /// `cargo test --lib works_a_real_window -- --ignored --nocapture`.
    #[test]
    #[ignore = "uses the real mouse and keyboard"]
    fn works_a_real_window() {
        use super::super::minds::{Brain, Lost, Minds, Provider, Tier};
        struct None0;
        impl Minds for None0 {
            fn keys(&self) -> Vec<Provider> {
                vec![]
            }
            fn ready(&self) -> Vec<Provider> {
                vec![]
            }
            fn open(&self, _: Provider, _: Tier) -> Option<Box<dyn Brain>> {
                None
            }
            fn rest(&self, _: Provider, _: &Lost) {}
        }
        const FORM: &str = "Add-Type -AssemblyName System.Windows.Forms; $f=New-Object Windows.Forms.Form; $f.Text='Pilot test window'; $f.TopMost=$true; \
            $t=New-Object Windows.Forms.TextBox; $t.AccessibleName='Field'; $t.Top=20; $t.Width=200; \
            $b=New-Object Windows.Forms.Button; $b.Text='Greet'; $b.Top=60; $b.Add_Click({$l.Text='Hello '+$t.Text}); \
            $l=New-Object Windows.Forms.Label; $l.Top=100; $l.Width=250; $f.Controls.AddRange(@($t,$b,$l)); [void]$f.ShowDialog()";
        let mut form = std::process::Command::new("powershell.exe")
            .args(["-NoProfile", "-Command", FORM])
            .creation_flags(0x0800_0000)
            .spawn()
            .unwrap();
        let world = Arc::new(Windows::default());
        world.warm(); // as the app does when it starts
        let path = std::env::temp_dir().join("orvyn-pilot-real.json");
        let pilot = super::super::Pilot::new(
            world.clone(),
            Arc::new(None0),
            super::super::purse::Purse::load(path.clone()),
            super::super::skills::Skills::load(path.with_extension("skills")),
            super::super::later::List::load(path.with_extension("later")),
            Box::new(|| {}),
            Box::new(|_| {}),
        );
        let t = Instant::now();
        while world.focus("Pilot test window").is_err() && t.elapsed() < Duration::from_secs(10) {
            std::thread::sleep(Duration::from_millis(100));
        }
        let mut took = vec![];
        for wish in ["click Field", "type wörld", "click Greet"] {
            // never into another window
            if world.look().map(|s| s.title).as_deref() != Ok("Pilot test window") {
                break;
            }
            let t = Instant::now();
            pilot.start(wish, "test").unwrap();
            while pilot.view().status.busy() {
                std::thread::sleep(Duration::from_millis(2));
            }
            took.push((wish, pilot.view().status, t.elapsed()));
        }
        std::thread::sleep(Duration::from_millis(200));
        let end = world.look();
        let pic = world.picture();
        let _ = form.kill();
        let _ = form.wait();
        println!("{took:?}");
        assert!(
            end.is_ok_and(|s| s.title == "Pilot test window" && s.shows("Hello wörld")),
            "{took:?}"
        );
        assert!(pic.is_ok_and(|(j, f)| j.starts_with(&[0xFF, 0xD8]) && f.w <= 1456));
    }
}
