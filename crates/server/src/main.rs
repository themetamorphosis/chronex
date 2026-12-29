mod api;
mod archive;
mod backup;
mod download;
mod drawings;
mod fetch;
mod indicators;
#[cfg(test)]
mod memory;
mod orders;
mod page;
mod ready;
mod results;
mod sessions;
mod start;
mod uninstall;
mod update;

use std::{
    collections::HashMap,
    fs::File,
    path::{Path, PathBuf},
    process::ExitCode,
};

use fetch::Sources;
use page::Page;
use tv_core::{Minute, SYMBOLS, Symbol};

const USAGE: &str = "Usage:
  chronex [--port 8080] [--data FOLDER] [--web web/dist] [--browser PROGRAM] [--source URL] [--ready URL]
          [--retry-wait 1]
  chronex install
  chronex serve [--port 8080] [--data data] [--web web/dist] [--source URL] [--ready URL] [--retry-wait 1]
  chronex download [EUR_USD] [XAU_USD] [--data data] [--from 2003-05-05] [--until 2026-12-21] [--pause 2]
                   [--source URL] [--retry-wait 1]
  chronex share [--data data]

           without a command: starts the app with your own data folder and opens it in the browser
install    Linux and Mac only: puts a chronex icon on the desktop and among the apps
serve      starts only the server, on this computer only; without prices it offers to fetch them
download   fills missing days up to yesterday; run it again to continue after a stop
           --from goes further back than the file does
           --pause asks one file at a time, that many seconds apart, and waits out refusals
share      makes the ready-made EUR_USD files in the folder share, one for every year. See upload.sh";

fn main() -> ExitCode {
    let mut args = std::env::args_os().skip(1).peekable();
    #[cfg(windows)]
    if args.peek().is_some_and(|arg| arg == "--finish-update") {
        args.next();
        return update::finish(args);
    }
    let resumed = args.next_if(|arg| arg == "--resume-after-update").is_some();
    match run(args.map(|arg| arg.into_string().expect("arguments must be valid UTF-8")).collect(), resumed) {
        Ok(()) => ExitCode::SUCCESS,
        Err(problem) => {
            eprintln!("FAILED: {problem}");
            if std::env::args().len() == 1 {
                start::wait_for_enter();
            }
            ExitCode::FAILURE
        }
    }
}

fn run(args: Vec<String>, resumed: bool) -> Result<(), String> {
    let mut words = Vec::new();
    let mut options = HashMap::new();
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        match arg.strip_prefix("--") {
            Some(name) => {
                let value = args.next().ok_or_else(|| format!("--{name} needs a value\n\n{USAGE}"))?;
                options.insert(name.to_string(), value);
            }
            None => words.push(arg),
        }
    }
    let data = options.remove("data").map(PathBuf::from);
    let here = || data.clone().unwrap_or("data".into());
    let mut option = |name: &str, default: &str| options.remove(name).unwrap_or(default.to_string());

    match words.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        [] => {
            let sources = Sources {
                days: option("source", download::DUKASCOPY),
                ready: option("ready", ready::URL),
                retry_wait: download::parse_wait(&option("retry-wait", "1"))?,
            };
            let port = options.remove("port").map(|port| parse_port(&port)).transpose()?;
            let page = Page::find(options.remove("web"));
            let browser = options.remove("browser");
            no_more(&options)?;
            start::run(data, page, port, browser, sources, resumed)
        }
        #[cfg(any(target_os = "linux", target_os = "macos"))]
        ["install"] => {
            no_more(&options)?;
            start::install()
        }
        ["serve"] => {
            let port = parse_port(&option("port", "8080"))?;
            let sources = Sources {
                days: option("source", download::DUKASCOPY),
                ready: option("ready", ready::URL),
                retry_wait: download::parse_wait(&option("retry-wait", "1"))?,
            };
            let page = Page::find(options.remove("web"));
            no_more(&options)?;
            let (app, _) = api::app(&here(), page, sources, None, None)?;
            let listener = api::listen(port).map_err(|e| format!("can't use port {port}: {e}"))?;
            api::serve(app, listener)
        }
        ["download", ref rest @ ..] => {
            let find = |id: &&str| Symbol::find(id).ok_or_else(|| format!("Unknown symbol {id}\n\n{USAGE}"));
            let symbols = match rest {
                [] => SYMBOLS.to_vec(),
                _ => rest.iter().map(find).collect::<Result<_, _>>()?,
            };
            let source = option("source", download::DUKASCOPY);
            let until = download::parse_until(options.remove("until"))?;
            let settings = download::Settings {
                source,
                from: download::parse_from(options.remove("from"), until)?,
                pause: options.remove("pause").map(|text| download::parse_wait(&text)).transpose()?,
                wait_out: false,
                until,
                retry_wait: download::parse_wait(&options.remove("retry-wait").unwrap_or("1".into()))?,
            };
            no_more(&options)?;
            download::run(&here().join("history"), &symbols, &settings, &download::Progress::default())
        }
        ["share"] => {
            no_more(&options)?;
            let symbol = Symbol::find(ready::SYMBOL).expect("the app has it");
            ready::share(&here().join("history"), &here().join("share"), symbol)
        }
        _ => Err(format!("I don't know that command.\n\n{USAGE}")),
    }
}

fn parse_port(text: &str) -> Result<u16, String> {
    text.parse().map_err(|_| "--port must be a number up to 65535".into())
}

fn no_more(options: &HashMap<String, String>) -> Result<(), String> {
    match options.keys().next() {
        Some(name) => Err(format!("Unknown option --{name}\n\n{USAGE}")),
        None => Ok(()),
    }
}

fn load(path: &Path, symbol: Symbol) -> Result<Vec<Minute>, String> {
    let in_file = |e: String| format!("{}: {e}", path.display());
    let file = File::open(path).map_err(|e| in_file(e.to_string()))?;
    tv_core::read(file, symbol.decimals).map_err(in_file)
}
