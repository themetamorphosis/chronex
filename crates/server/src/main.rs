mod api;
mod backup;
mod download;
mod drawings;
mod fetch;
mod indicators;
#[cfg(test)]
mod memory;
mod orders;
mod results;
mod sessions;

use std::{collections::HashMap, fs::File, path::Path, process::ExitCode};

use tv_core::{Minute, SYMBOLS, Symbol};

const USAGE: &str = "Usage:
  chronex serve [--port 8080] [--data data] [--web web/dist] [--source URL] [--retry-wait 1]
  chronex download [EUR_USD] [XAU_USD] [--data data] [--from 2003-05-05] [--until 2026-12-21] [--pause 2]
                   [--source URL] [--retry-wait 1]

serve      starts the app on this computer only; without prices it offers to fetch them
download   fills missing days up to yesterday; run it again to continue after a stop
           --from goes further back than the file does
           --pause asks one file at a time, that many seconds apart, and waits out refusals";

fn main() -> ExitCode {
    match run(std::env::args().skip(1).collect()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(problem) => {
            eprintln!("FAILED: {problem}");
            ExitCode::FAILURE
        }
    }
}

fn run(args: Vec<String>) -> Result<(), String> {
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
    let mut option = |name: &str, default: &str| options.remove(name).unwrap_or(default.to_string());
    let data = option("data", "data");
    let history = Path::new(&data).join("history");

    match words.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        ["serve"] => {
            let port = option("port", "8080").parse().map_err(|_| "--port must be a number up to 65535")?;
            let web = option("web", "web/dist");
            let source = option("source", download::DUKASCOPY);
            let retry_wait = download::parse_wait(&option("retry-wait", "1"))?;
            no_more(&options)?;
            api::serve(Path::new(&data), Path::new(&web), port, source, retry_wait)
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
            download::run(&history, &symbols, &settings, &download::Progress::default())
        }
        _ => Err(format!("I don't know that command.\n\n{USAGE}")),
    }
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
