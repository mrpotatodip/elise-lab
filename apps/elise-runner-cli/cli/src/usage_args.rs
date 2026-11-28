use crate::args::Parsed;
use crate::table::{self, Spec};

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

pub fn route(args: &[String]) -> Option<Parsed> {
    let wants_help = args.iter().any(|arg| arg == "--help" || arg == "-h");
    let renamed = |name: String, rest: &[String]| -> Option<Parsed> {
        Some(crate::args::parse(&std::iter::once(name).chain(rest.iter().cloned()).collect::<Vec<_>>()))
    };
    match args {
        [first, second, third, rest @ ..] if first == "usage" && second == "budget" && third == "set" => {
            renamed("usage-budget-set".to_string(), rest)
        }
        [first, second, rest @ ..] if first == "key" && matches!(second.as_str(), "status" | "set" | "remove") => {
            renamed(format!("key-{second}"), rest)
        }
        [first, second, ..] if first == "usage" && second == "budget" && !wants_help => {
            Some(Parsed::Usage("`usage budget` needs `set`: `elise usage budget set <usd>`".to_string()))
        }
        [first, ..] if first == "key" && !wants_help => {
            Some(Parsed::Usage("`key` needs a subcommand: `elise key status`, `set` or `remove`".to_string()))
        }
        _ => None,
    }
}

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

fn build(command: &str, spec: &Spec, rest: &[String]) -> Result<Request, String> {
    let mut positional: Vec<&str> = Vec::new();
    let (mut json, mut yes) = (false, false);
    for item in rest {
        let name = item.split_once('=').map_or(item.as_str(), |(name, _)| name);
        let is_amount = command == "usage-budget-set" && item.parse::<f64>().is_ok();
        if !item.starts_with('-') || is_amount {
            positional.push(item);
        } else if !table::accepts(spec, name) && !table::accepts(spec, item) {
            return Err(format!("`{}` does not take `{name}`", spec.name.replace('-', " ")));
        } else if name == "--json" {
            json = true;
        } else if name == "--yes" || name == "-y" {
            yes = true;
        }
    }
    match (command, positional.as_slice()) {
        ("usage", []) => Ok(Request::Usage { json }),
        ("usage-budget-set", [amount]) => Ok(Request::BudgetSet { usd: amount_of(amount)?, json }),
        ("usage-budget-set", []) => Err("`usage budget set` needs an amount in dollars, or `default`".to_string()),
        ("key-status", []) => Ok(Request::KeyStatus { json }),
        ("key-set", []) => Ok(Request::KeySet { json }),
        ("key-set", _) => Err(KEY_ARGUMENT.to_string()),
        ("key-remove", []) => Ok(Request::KeyRemove { yes, json }),
        _ => Err(format!("too many arguments for `{}`", command.replace('-', " "))),
    }
}

pub fn parse(command: &str, spec: &Spec, rest: &[String]) -> Option<Parsed> {
    if !COMMANDS.contains(&command) {
        return None;
    }
    Some(match build(command, spec, rest) {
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
