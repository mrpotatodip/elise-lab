use crate::args::Parsed;
use crate::line::{typed_name, Line};

#[derive(Debug, PartialEq)]
pub enum Request {
    Usage { json: bool },
    BudgetSet { usd: Option<f64>, json: bool },
    KeyStatus { json: bool },
    KeySet { json: bool },
    KeyRemove { yes: bool, json: bool },
}

pub const COMMANDS: [&str; 5] = ["usage", "usage-budget-set", "key-status", "key-set", "key-remove"];

const KEY_ARGUMENT: &str =
    "`key set` takes no argument: the key is read from standard input or ELISE_ANTHROPIC_KEY, never from the command line";

fn amount_of(text: &str) -> Result<Option<f64>, String> {
    let problem = "`usage budget set` takes a dollar amount from 0 with at most two decimals, or `default` for the platform default";
    if text == "default" {
        return Ok(None);
    }
    let usd: f64 = text.trim_start_matches('$').parse().map_err(|_| problem.to_string())?;
    let cents = usd * 100.0;
    if !usd.is_finite() || usd < 0.0 || (cents - cents.round()).abs() > 1e-6 {
        return Err(problem.to_string());
    }
    Ok(Some(usd))
}

fn build(command: &str, line: &Line) -> Result<Request, String> {
    let (json, yes) = (line.switch("--json"), line.switch("--yes"));
    let words = line.words();
    let positional: Vec<&str> = words.iter().map(String::as_str).collect();
    match (command, positional.as_slice()) {
        ("usage", []) => Ok(Request::Usage { json }),
        ("usage-budget-set", [amount]) => Ok(Request::BudgetSet { usd: amount_of(amount)?, json }),
        ("usage-budget-set", []) => Err("`usage budget set` needs an amount in dollars, or `default`".to_string()),
        ("key-status", []) => Ok(Request::KeyStatus { json }),
        ("key-set", []) => Ok(Request::KeySet { json }),
        ("key-set", _) => Err(KEY_ARGUMENT.to_string()),
        ("key-remove", []) => Ok(Request::KeyRemove { yes, json }),
        _ => Err(format!("too many arguments for `{}`", typed_name(command))),
    }
}

pub fn parse(command: &str, line: &Line) -> Option<Parsed> {
    if !COMMANDS.contains(&command) {
        return None;
    }
    Some(match build(command, line) {
        Ok(request) => Parsed::Command(crate::args::Command::Usage(request)),
        Err(problem) => Parsed::Usage(problem),
    })
}

#[cfg(test)]
mod tests {
    use super::amount_of;

    #[test]
    fn a_budget_is_dollars_to_the_cent_or_default() {
        assert_eq!(amount_of("50"), Ok(Some(50.0)));
        assert_eq!(amount_of("$12.34"), Ok(Some(12.34)));
        assert_eq!(amount_of("0"), Ok(Some(0.0)));
        assert_eq!(amount_of("default"), Ok(None));
        for bad in ["-5", "1.234", "ten", "NaN", "inf", ""] {
            assert!(amount_of(bad).is_err(), "{bad}");
        }
    }
}
