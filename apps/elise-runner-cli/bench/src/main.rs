use elise_runner_bench::compare::compare;
use elise_runner_bench::replay::{replay_command, Asked};
use elise_runner_core::scan::{replay, saved_candidates, Replay, Tools};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

const USAGE: &str = "Usage:
  elise-bench compare --problems <problems.json> <scan folder>...
  elise-bench replay <saved set folder> --model <model> [--rounds 5] [--max-usd 24]";

const ROUNDS: usize = 5;
const MAX_USD: f64 = 24.0;

fn main() -> ExitCode {
    match run(std::env::args().skip(1).collect()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(why) => {
            eprintln!("{why}");
            ExitCode::FAILURE
        }
    }
}

fn take(args: &mut Vec<String>, option: &str) -> Result<Option<String>, String> {
    let Some(at) = args.iter().position(|arg| arg == option) else {
        return Ok(None);
    };
    if at + 1 >= args.len() {
        return Err(format!("{option} needs a value.\n{USAGE}"));
    }
    args.remove(at);
    Ok(Some(args.remove(at)))
}

fn number<T: std::str::FromStr + PartialOrd + Default>(option: &str, text: Option<String>, or: T) -> Result<T, String> {
    let Some(text) = text else {
        return Ok(or);
    };
    let read = text.parse::<T>().ok().filter(|value| *value > T::default());
    read.ok_or_else(|| format!("{option} needs a number above 0, not {text}."))
}

fn run(mut args: Vec<String>) -> Result<(), String> {
    let command = if args.is_empty() { String::new() } else { args.remove(0) };
    match command.as_str() {
        "compare" => {
            let problems = take(&mut args, "--problems")?.ok_or(USAGE)?;
            if args.is_empty() || args.iter().any(|arg| arg.starts_with('-')) {
                return Err(USAGE.to_string());
            }
            let scans: Vec<PathBuf> = args.iter().map(PathBuf::from).collect();
            println!("{}", compare(&scans, Path::new(&problems))?.report());
            Ok(())
        }
        "replay" => {
            let model = take(&mut args, "--model")?.ok_or(USAGE)?;
            let rounds = number("--rounds", take(&mut args, "--rounds")?, ROUNDS)?;
            let max_usd = number("--max-usd", take(&mut args, "--max-usd")?, MAX_USD)?;
            let [set] = args.as_slice() else {
                return Err(USAGE.to_string());
            };
            replay_set(Path::new(set), &model, rounds, max_usd)
        }
        _ => Err(USAGE.to_string()),
    }
}

fn replay_set(set: &Path, model: &str, rounds: usize, max_usd: f64) -> Result<(), String> {
    let candidates = saved_candidates(set)?;
    let tools = Tools::locate(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../elise-engine-api/skills"));
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().map_err(|e| format!("Could not start: {e}"))?;
    let asked = Asked { candidates: &candidates, rounds, max_usd, model };
    let replay_of = Replay { set, model, rounds, max_usd };
    replay_command(&asked, &mut std::io::stdin().lock(), &mut std::io::stdout(), || runtime.block_on(replay(&replay_of, &tools)))
}
