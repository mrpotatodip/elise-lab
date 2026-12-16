use elise_runner_bench::replay::{replay_command, Asked};
use elise_runner_core::scan::Replayed;
use std::collections::BTreeMap;

fn run(typed: &str, done: Option<Replayed>) -> (bool, String, Result<(), String>) {
    let candidates = ["fp-1".to_string(), "fp-2".to_string()];
    let asked = Asked { candidates: &candidates, rounds: 3, max_usd: 9.0, model: "made-up-model" };
    let mut printed = Vec::new();
    let mut started = false;
    let ran = replay_command(&asked, &mut typed.as_bytes(), &mut printed, || {
        started = true;
        done.unwrap_or(Replayed { rounds: Vec::new(), spent_usd: 0.0, stopped: None })
    });
    (started, String::from_utf8(printed).unwrap(), ran)
}

fn round(first: &str, second: &str) -> BTreeMap<String, String> {
    BTreeMap::from([("fp-1".to_string(), first.to_string()), ("fp-2".to_string(), second.to_string())])
}

#[test]
fn it_says_how_many_agent_runs_and_the_most_it_spends_and_starts_only_on_yes() {
    for (typed, expected) in [("y\n", true), ("yes\n", true), ("\n", false), ("n\n", false), ("", false)] {
        let (started, printed, ran) = run(typed, None);

        assert_eq!((started, ran), (expected, Ok(())), "typed {typed:?}");
        assert!(printed.contains("6 Agent runs") && printed.contains("at most $9.00"), "{printed}");
    }
}

#[test]
fn it_prints_how_often_each_candidate_got_the_same_status() {
    let rounds = vec![round("confirmed", "rejected"), round("confirmed", "unchecked"), round("confirmed", "rejected")];

    let (_, printed, ran) = run("y\n", Some(Replayed { rounds, spent_usd: 1.5, stopped: None }));

    assert_eq!(ran, Ok(()));
    assert!(printed.contains("fp-1: confirmed 3 of 3"), "{printed}");
    assert!(printed.contains("fp-2: rejected 2 of 3, unchecked 1"), "{printed}");
    assert!(printed.contains("FAIL  Same candidate, same status: 83% (5 of 6), mark 95%"), "{printed}");
    assert!(printed.contains("Spent $1.50"), "{printed}");
}

#[test]
fn a_replay_that_stopped_is_an_error_and_keeps_the_rounds_it_finished() {
    let rounds = vec![round("confirmed", "rejected")];
    let done = Replayed { rounds, spent_usd: 0.5, stopped: Some("signed out".to_string()) };

    let (_, printed, ran) = run("y\n", Some(done));

    assert_eq!(ran, Err("signed out".to_string()));
    assert!(printed.contains("1 of 3 rounds") && printed.contains("fp-1: confirmed 1 of 1"), "{printed}");
}
