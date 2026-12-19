use crate::marks::{mark_line, most_common, share};
use elise_runner_core::scan::Replayed;
use std::io::{BufRead, Write};

const SAME_STATUS_MARK: usize = 95;
const UNCHECKED: &str = "unchecked";

pub struct Asked<'a> {
    pub candidates: &'a [String],
    pub rounds: usize,
    pub max_usd: f64,
    pub model: &'a str,
}

pub fn replay_command(
    asked: &Asked<'_>,
    input: &mut dyn BufRead,
    out: &mut dyn Write,
    start: impl FnOnce() -> Replayed,
) -> Result<(), String> {
    let printed = |e: std::io::Error| format!("Could not print or read: {e}");
    writeln!(
        out,
        "{} candidates checked {} times with {} at high effort: {} Agent runs, more only when one has to be asked again. It spends at most ${:.2}.",
        asked.candidates.len(),
        asked.rounds,
        asked.model,
        asked.candidates.len() * asked.rounds,
        asked.max_usd
    )
    .and_then(|()| write!(out, "Start? [y/N] "))
    .and_then(|()| out.flush())
    .map_err(printed)?;
    let mut typed = String::new();
    input.read_line(&mut typed).map_err(printed)?;
    if !matches!(typed.trim(), "y" | "yes") {
        return writeln!(out, "Not started.").map_err(printed);
    }
    let done = start();
    writeln!(out, "{}", summary(asked, &done)).map_err(printed)?;
    done.stopped.map_or(Ok(()), Err)
}

fn line(fingerprint: &str, statuses: &[&str]) -> (String, usize) {
    let common = most_common(statuses.iter().copied().filter(|status| *status != UNCHECKED));
    let Some((status, count)) = common else {
        return (format!("{fingerprint}: never checked"), 0);
    };
    let mut others: Vec<&str> = statuses.iter().copied().filter(|other| *other != status).collect();
    others.sort_unstable();
    let others: String = others.chunk_by(|a, b| a == b).map(|same| format!(", {} {}", same[0], same.len())).collect();
    (format!("{fingerprint}: {status} {count} of {}{others}", statuses.len()), count)
}

fn summary(asked: &Asked<'_>, done: &Replayed) -> String {
    let rounds = done.rounds.len();
    let mut lines = vec![format!("{rounds} of {} rounds finished.", asked.rounds)];
    let mut same = 0;
    for fingerprint in asked.candidates {
        let statuses: Vec<&str> = done.rounds.iter().map(|round| round.get(fingerprint).map_or(UNCHECKED, String::as_str)).collect();
        let (text, count) = line(fingerprint, &statuses);
        same += count;
        lines.push(text);
    }
    let measured = share(same, asked.candidates.len() * rounds).filter(|_| rounds > 1);
    lines.push(mark_line("Same candidate, same status", measured, SAME_STATUS_MARK));
    lines.push(format!("Spent ${:.2}", done.spent_usd));
    lines.join("\n")
}
