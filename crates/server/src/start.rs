//! `chronex` without a command: starts the app for someone who only downloaded this program, and opens the browser.

use std::{
    io::{IsTerminal, Read, Write},
    net::{SocketAddr, TcpListener, TcpStream},
    ops::Range,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::Duration,
};

use crate::{api, page::Page};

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
    source: String,
    retry_wait: Duration,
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
    let (app, fetch) = api::app(&data, page, source, retry_wait, own)?;
    fetch.daily()?;
    open(listener.local_addr().map_err(|e| e.to_string())?.port(), browser);
    println!("Close this window to stop chronex.");
    api::serve(app, listener)
}

/// Away from the program, so that a newer version finds it.
fn own_folder() -> Result<PathBuf, String> {
    let set = |name| std::env::var_os(name).filter(|value| !value.is_empty()).map(PathBuf::from);
    let folder = if cfg!(windows) {
        set("LOCALAPPDATA")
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
    let mut command = match browser {
        Some(program) => Command::new(program),
        None if cfg!(windows) => {
            let mut command = Command::new("rundll32");
            command.arg("url.dll,FileProtocolHandler");
            command
        }
        None => Command::new("xdg-open"),
    };
    command.arg(&url).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    // Closing this window must not close the browser too.
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut command, 0);
    match command.spawn() {
        Ok(_) => println!("Opened {url} in your browser."),
        Err(_) => println!("Open {url} in your browser."),
    }
}

/// The window of a program that was double-clicked closes when it ends, before anyone can read why.
pub fn wait_for_enter() {
    if std::io::stdin().is_terminal() {
        println!("Press Enter to close this window.");
        let _ = std::io::stdin().read_line(&mut String::new());
    }
}

/// Where `install` puts the program.
#[cfg(target_os = "linux")]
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

/// Copies the program next to its data, so that the downloaded one can be deleted, and makes the icons.
#[cfg(target_os = "linux")]
pub fn install() -> Result<(), String> {
    use std::{fs, os::unix::fs::PermissionsExt};

    fn write(file: &Path, content: &[u8], mode: u32) -> Result<(), String> {
        // Under another name first: a program that runs can't be written to, but it can be replaced.
        let new = file.with_extension("new");
        fs::create_dir_all(file.parent().unwrap())
            .and_then(|_| fs::write(&new, content))
            .and_then(|_| fs::set_permissions(&new, fs::Permissions::from_mode(mode)))
            .and_then(|_| fs::rename(&new, file))
            .map_err(|e| format!("{}: {e}", file.display()))
    }

    let folder = own_folder()?;
    let (program, icon) = (program(&folder), folder.join("chronex.svg"));
    let this = std::env::current_exe().and_then(fs::read).map_err(|e| e.to_string())?;
    write(&program, &this, 0o755)?;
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
    fn a_running_chronex_is_found() {
        let port = answering("HTTP/1.1 200 OK\r\n\r\n{\"updates\":0}");
        assert!(matches!(find_port(port..port + 1), Ok(Found::Running(found)) if found == port));
    }
}
