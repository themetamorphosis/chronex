//! `chronex` without a command: starts the app for someone who only downloaded this program, and opens it in a window of its own.

use std::{
    io::{IsTerminal, Read, Write},
    net::{SocketAddr, TcpListener, TcpStream},
    ops::Range,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::Arc,
    time::Duration,
};

use crate::{api, fetch::Sources, page::Page, update::Updater};

const PORTS: Range<u16> = 8080..8090;
/// Another chronex can be loading its prices, and answers when it is done.
const PATIENCE: Duration = Duration::from_secs(20);

enum Found {
    Free(TcpListener),
    Running(u16),
}

pub fn run(
    data: Option<PathBuf>,
    page: Page,
    port: Option<u16>,
    browser: Option<String>,
    sources: Sources,
    resumed: bool,
) -> Result<(), String> {
    // Only the ready-made program with its own folder can be uninstalled.
    let named = data.is_some();
    let data = data.map_or_else(own_folder, Ok)?;
    let own = (!named && page.is_inside()).then(|| data.clone());
    // Before the prices are loaded, so that a second start meanwhile finds this one.
    let listener = match find_port(port.map_or(PORTS, |port| port..port.saturating_add(1)))? {
        Found::Free(listener) => listener,
        Found::Running(port) => {
            println!("chronex is already running.");
            open(port, browser);
            return Ok(());
        }
    };
    println!("Starting chronex. Prices and saved work are in {}", data.display());
    let address = listener.local_addr().map_err(|e| e.to_string())?;
    let updater =
        own.as_ref().and_then(|_| Updater::new((port.unwrap_or(0) == 0).then_some(address.port()))).map(Arc::new);
    let (app, _) = api::app(&data, page, sources, own, updater.clone())?;
    if !resumed {
        open(address.port(), browser);
    }
    println!("Close this window to stop chronex.");
    let Some(updater) = updater else { return api::serve(app, listener) };
    let signal = updater.clone();
    api::serve_until(app, listener, async move { signal.wait().await })?;
    updater.restart()
}

/// Away from the program, so that a newer version finds it.
fn own_folder() -> Result<PathBuf, String> {
    let set = |name| std::env::var_os(name).filter(|value| !value.is_empty()).map(PathBuf::from);
    let folder = if cfg!(windows) {
        set("LOCALAPPDATA")
    } else if cfg!(target_os = "macos") {
        set("HOME").map(|home| home.join("Library/Application Support"))
    } else {
        set("XDG_DATA_HOME").or_else(|| Some(set("HOME")?.join(".local/share")))
    };
    Ok(folder.ok_or("can't find your home folder. Name one with --data")?.join("chronex"))
}

fn find_port(ports: Range<u16>) -> Result<Found, String> {
    let mut problem = None;
    for port in ports {
        match api::listen(port) {
            Ok(listener) => return Ok(Found::Free(listener)),
            Err(_) if is_chronex(port) => return Ok(Found::Running(port)),
            Err(e) => problem = problem.or(Some(format!("can't use port {port}: {e}"))),
        }
    }
    Err(problem.unwrap_or("--port must be below 65535".into()))
}

fn is_chronex(port: u16) -> bool {
    let ask = || -> std::io::Result<String> {
        let mut stream = TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], port)), Duration::from_secs(2))?;
        stream.set_read_timeout(Some(PATIENCE))?;
        let request = format!("GET /api/history HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
        stream.write_all(request.as_bytes())?;
        let mut answer = String::new();
        stream.take(10_000).read_to_string(&mut answer)?;
        Ok(answer)
    };
    ask().is_ok_and(|answer| answer.starts_with("HTTP/1.1 200") && answer.contains("\"updates\":"))
}

fn open(port: u16, browser: Option<String>) {
    let url = format!("http://127.0.0.1:{port}");
    let mut command = opener(&url, browser, installed());
    command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    // Closing this window must not close the browser too.
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut command, 0);
    match command.spawn() {
        Ok(_) => println!("Opened {url}."),
        Err(_) => println!("Open {url} in your browser."),
    }
}

/// These can show one page in a window without tabs and address bar. Other browsers open a tab.
fn opener(url: &str, browser: Option<String>, own_window: Option<PathBuf>) -> Command {
    if let Some(program) = browser {
        let mut command = Command::new(program);
        command.arg(url);
        command
    } else if let Some(program) = own_window {
        let mut command = Command::new(program);
        command.arg(format!("--app={url}"));
        command
    } else if cfg!(windows) {
        let mut command = Command::new("rundll32");
        command.args(["url.dll,FileProtocolHandler", url]);
        command
    } else {
        let mut command = Command::new(if cfg!(target_os = "macos") { "open" } else { "xdg-open" });
        command.arg(url);
        command
    }
}

/// The first of Brave, Chrome, Chromium and Edge that is installed.
fn installed() -> Option<PathBuf> {
    let (folders, names): (Vec<PathBuf>, &[&str]) = if cfg!(windows) {
        let folders = ["PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA"];
        (
            folders.iter().filter_map(std::env::var_os).map(PathBuf::from).collect(),
            &[
                r"BraveSoftware\Brave-Browser\Application\brave.exe",
                r"Google\Chrome\Application\chrome.exe",
                r"Chromium\Application\chrome.exe",
                r"Microsoft\Edge\Application\msedge.exe",
            ],
        )
    } else if cfg!(target_os = "macos") {
        let home = std::env::var_os("HOME").map(|home| PathBuf::from(home).join("Applications"));
        (
            std::iter::once("/Applications".into()).chain(home).collect(),
            &[
                "Brave Browser.app/Contents/MacOS/Brave Browser",
                "Google Chrome.app/Contents/MacOS/Google Chrome",
                "Chromium.app/Contents/MacOS/Chromium",
                "Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            ],
        )
    } else {
        let path = std::env::var_os("PATH").unwrap_or_default();
        (
            std::env::split_paths(&path).collect(),
            &[
                "brave-browser",
                "brave",
                "google-chrome",
                "google-chrome-stable",
                "chromium",
                "chromium-browser",
                "microsoft-edge",
            ],
        )
    };
    first(&folders, names)
}

/// The names come in the order of preference, so each is looked for in every folder before the next.
fn first(folders: &[PathBuf], names: &[&str]) -> Option<PathBuf> {
    names.iter().flat_map(|name| folders.iter().map(move |folder| folder.join(name))).find(|file| file.is_file())
}

/// The window of a program that was double-clicked closes when it ends, before anyone can read why.
pub fn wait_for_enter() {
    if std::io::stdin().is_terminal() {
        println!("Press Enter to close this window.");
        let _ = std::io::stdin().read_line(&mut String::new());
    }
}

/// Where `install` puts the program.
#[cfg(any(target_os = "linux", target_os = "macos"))]
pub fn program(folder: &Path) -> PathBuf {
    folder.join("chronex")
}

/// In the app menu and on the desktop.
#[cfg(target_os = "linux")]
pub fn icons(folder: &Path) -> [PathBuf; 2] {
    let asked = Command::new("xdg-user-dir").arg("DESKTOP").output().ok();
    let desktop = asked.and_then(|out| Some(PathBuf::from(String::from_utf8(out.stdout).ok()?.trim())));
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
    let desktop = desktop.filter(|folder| folder.is_absolute()).unwrap_or(home.join("Desktop"));
    [folder.with_file_name("applications"), desktop].map(|folder| folder.join("chronex.desktop"))
}

/// The app that starts the program, and the link to it on the desktop. Finder hides the ending of an app, but not of a link.
#[cfg(target_os = "macos")]
pub fn icons() -> [PathBuf; 2] {
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
    ["Applications/chronex.app", "Desktop/chronex"].map(|icon| home.join(icon))
}

/// Inside the app.
#[cfg(target_os = "macos")]
pub const LAUNCHER: &str = "Contents/MacOS/chronex";

/// Starts the program in a Terminal window, because closing that window stops it.
#[cfg(any(target_os = "macos", test))]
pub fn launcher(program: &Path) -> String {
    let quoted = program.display().to_string().replace('\'', r"'\''");
    format!("#!/bin/sh\nexec /usr/bin/open -a Terminal '{quoted}'\n")
}

#[cfg(not(windows))]
pub fn remove_program(program: &Path) -> std::io::Result<()> {
    std::fs::remove_file(program)
}

/// Windows doesn't delete a program that runs. A hidden command does it as soon as this one has ended.
#[cfg(windows)]
pub fn remove_program(program: &Path) -> std::io::Result<()> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    // The name goes around the command line, where some of its characters would mean something.
    Command::new("cmd")
        .raw_arg(
            r#"/D /V:OFF /S /C "for /L %i in (1,1,60) do @if exist "%CHRONEX_PROGRAM%" (ping -n 2 127.0.0.1 >nul & del /F /Q "%CHRONEX_PROGRAM%")""#,
        )
        .env("CHRONEX_PROGRAM", program)
        .current_dir(std::env::temp_dir())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map(|_| ())
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn write(file: &Path, content: &[u8], mode: u32) -> Result<(), String> {
    use std::{fs, os::unix::fs::PermissionsExt};
    // Under another name first: a program that runs can't be written to, but it can be replaced.
    let new = file.with_extension("new");
    fs::create_dir_all(file.parent().unwrap())
        .and_then(|_| fs::write(&new, content))
        .and_then(|_| fs::set_permissions(&new, fs::Permissions::from_mode(mode)))
        .and_then(|_| fs::rename(&new, file))
        .map_err(|e| format!("{}: {e}", file.display()))
}

/// Copies the program next to its data, so that the downloaded one can be deleted.
#[cfg(any(target_os = "linux", target_os = "macos"))]
fn copy_program(folder: &Path) -> Result<PathBuf, String> {
    let program = program(folder);
    let this = std::env::current_exe().and_then(std::fs::read).map_err(|e| e.to_string())?;
    write(&program, &this, 0o755)?;
    Ok(program)
}

/// Copies the program and makes the icons.
#[cfg(target_os = "linux")]
pub fn install() -> Result<(), String> {
    let folder = own_folder()?;
    let (program, icon) = (copy_program(&folder)?, folder.join("chronex.svg"));
    write(&icon, include_bytes!("../../../chronex.svg"), 0o644)?;
    let entry = format!(
        "[Desktop Entry]\nType=Application\nName=chronex\nComment=Manual backtesting of EUR/USD and XAU/USD\n\
         Exec=\"{}\"\nIcon={}\nTerminal=true\nCategories=Office;Finance;\n",
        program.display(),
        icon.display()
    );
    let [in_menu, on_desktop] = icons(&folder);
    for file in [&in_menu, &on_desktop] {
        write(file, entry.as_bytes(), 0o755)?;
        println!("Made {}", file.display());
    }
    // GNOME starts an icon on the desktop only if it is marked as trusted.
    let trusted = Command::new("gio").arg("set").arg(&on_desktop).args(["metadata::trusted", "true"]).output();
    if !trusted.is_ok_and(|out| out.status.success()) {
        println!("If the desktop icon doesn't start: right-click it and choose Allow Launching.");
    }
    println!("chronex is installed. Start it with its icon. You can delete the downloaded files.");
    Ok(())
}

/// Copies the program and makes the app that starts it. An app made here is not blocked, unlike a downloaded one.
#[cfg(target_os = "macos")]
pub fn install() -> Result<(), String> {
    let program = copy_program(&own_folder()?)?;
    let [app, on_desktop] = icons();
    // Without the last two keys, macOS can ask for Rosetta, because the launcher is a script.
    let about = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleName</key><string>chronex</string>
    <key>CFBundleIdentifier</key><string>io.github.themetamorphosis.chronex</string>
    <key>CFBundlePackageType</key><string>APPL</string>
    <key>CFBundleShortVersionString</key><string>{version}</string>
    <key>CFBundleVersion</key><string>{version}</string>
    <key>CFBundleExecutable</key><string>chronex</string>
    <key>CFBundleIconFile</key><string>chronex</string>
    <key>LSArchitecturePriority</key><array><string>arm64</string></array>
    <key>LSRequiresNativeExecution</key><true/>
</dict>
</plist>
"#,
        version = env!("CARGO_PKG_VERSION")
    );
    write(&app.join("Contents/Info.plist"), about.as_bytes(), 0o644)?;
    write(&app.join("Contents/Resources/chronex.icns"), include_bytes!("../chronex.icns"), 0o644)?;
    write(&app.join(LAUNCHER), launcher(&program).as_bytes(), 0o755)?;
    println!("Made {}", app.display());
    // macOS asks whether Terminal may use the desktop. After a no, the app is still there.
    if std::fs::read_link(&on_desktop).is_ok_and(|to| to == app) {
        println!("{} is there already", on_desktop.display());
    } else {
        match std::os::unix::fs::symlink(&app, &on_desktop) {
            Ok(()) => println!("Made {}", on_desktop.display()),
            Err(e) => println!("No icon on the desktop: {e}"),
        }
    }
    println!("chronex is installed. Start it with its icon. You can delete the downloaded files.");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Something that answers every request with this.
    fn answering(text: &'static str) -> u16 {
        let listener = api::listen(0).unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for mut stream in listener.incoming().flatten() {
                let _ = stream.read(&mut [0; 1000]);
                let _ = stream.write_all(text.as_bytes());
            }
        });
        port
    }

    #[test]
    fn another_program_on_the_port_is_left_alone() {
        let port = answering("HTTP/1.1 200 OK\r\n\r\n<html>");
        match find_port(port..port.saturating_add(20)).unwrap() {
            Found::Free(listener) => assert_ne!(listener.local_addr().unwrap().port(), port),
            Found::Running(port) => panic!("took the program on {port} for chronex"),
        }
        let Err(problem) = find_port(port..port + 1) else { panic!("there is no other port") };
        assert!(problem.contains(&format!("can't use port {port}")), "{problem}");
    }

    #[test]
    fn it_opens_in_a_window_of_its_own() {
        let args = |command: Command| command.get_args().map(|a| a.to_str().unwrap().to_owned()).collect::<Vec<_>>();
        let own = opener("http://x", None, Some("/a/brave".into()));
        assert_eq!(own.get_program(), "/a/brave");
        assert_eq!(args(own), ["--app=http://x"]);
        let named = opener("http://x", Some("mine".into()), Some("/a/brave".into()));
        assert_eq!(named.get_program(), "mine");
        assert_eq!(args(named), ["http://x"]);
        assert_eq!(args(opener("http://x", None, None)).last().unwrap(), "http://x");
    }

    #[test]
    fn the_preferred_browser_wins_over_the_folder_order() {
        let folder = std::env::temp_dir().join(format!("chronex-browsers-{}", std::process::id()));
        let folders = [folder.join("a"), folder.join("b")];
        for (at, name) in folders.iter().zip(["second", "first"]) {
            std::fs::create_dir_all(at).unwrap();
            std::fs::write(at.join(name), "").unwrap();
        }
        assert_eq!(first(&folders, &["first", "second"]), Some(folders[1].join("first")));
        assert_eq!(first(&folders, &["none"]), None);
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn the_mac_icon_can_start_a_program_in_any_folder() {
        assert_eq!(
            launcher(Path::new("/Users/o'neil/Application Support/chronex")),
            "#!/bin/sh\nexec /usr/bin/open -a Terminal '/Users/o'\\''neil/Application Support/chronex'\n"
        );
    }

    #[test]
    fn a_running_chronex_is_found() {
        let port = answering("HTTP/1.1 200 OK\r\n\r\n{\"updates\":0}");
        assert!(matches!(find_port(port..port + 1), Ok(Found::Running(found)) if found == port));
    }
}
