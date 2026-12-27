use super::agent::{Agent, AgentOutcome, AgentRun, BoxFuture, End, FailureKind, NotReady, Readiness, StoppedBy, Usage};
use super::control::Stop;
use super::hub::Hub;
use super::phases::{Halt, ScanPlace};
use super::runs::{AgentRuns, Ask, Limits, Turn};
use super::spend::Spent;
use super::tests::test_job;
use super::tools::Tools;
use serde_json::json;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

struct SlowAgent {
    active: AtomicUsize,
    most_at_once: AtomicUsize,
    started: AtomicUsize,
    spend_all: bool,
}

impl SlowAgent {
    fn new(spend_all: bool) -> SlowAgent {
        SlowAgent { active: AtomicUsize::new(0), most_at_once: AtomicUsize::new(0), started: AtomicUsize::new(0), spend_all }
    }
}

impl Agent for SlowAgent {
    fn run<'a>(&'a self, run: AgentRun<'a>) -> BoxFuture<'a, Result<AgentOutcome, String>> {
        Box::pin(async move {
            self.started.fetch_add(1, Ordering::SeqCst);
            let log = run.work.join(format!("{}.log", run.name));
            let outcome = |end, cost: f64| AgentOutcome {
                end,
                answer: Some(json!({})),
                usage: Some(Usage { cost_usd: Some(cost), ..Usage::default() }),
                may_have_spent: true,
                log: log.clone(),
            };
            if run.prompt.starts_with("sign-out") {
                let end = End::Failed { kind: FailureKind::SignedOut, said: "logged out".into() };
                return Ok(outcome(end, 0.0));
            }
            let now = self.active.fetch_add(1, Ordering::SeqCst) + 1;
            self.most_at_once.fetch_max(now, Ordering::SeqCst);
            tokio::time::sleep(Duration::from_millis(20)).await;
            self.active.fetch_sub(1, Ordering::SeqCst);
            let cost = if self.spend_all {
                run.budget_usd
            } else if run.prompt.starts_with("hunt") {
                1.0
            } else {
                2.0
            };
            Ok(outcome(End::Done, cost))
        })
    }

    fn ready<'a>(&'a self, _check: Readiness, _stop: &'a Stop) -> BoxFuture<'a, Result<(), NotReady>> {
        Box::pin(async { Ok(()) })
    }

    fn prepare(&self, _work: &Path, _skill_dir: &str, _read_only_runs: bool) -> Result<(), String> {
        Ok(())
    }

    fn instruction_files(&self) -> &'static [&'static str] {
        &[]
    }

    fn usage_line(&self, _total: &Usage) -> String {
        String::new()
    }

    fn stop_message(&self, phase: &str, _why: StoppedBy<'_>, said: &str) -> String {
        format!("stopped {phase}: {said}")
    }
}

struct Setup {
    work: PathBuf,
    tools: Tools,
    stop: Stop,
}

fn setup(name: &str) -> Setup {
    let work = std::env::temp_dir().join(format!("eliselab-shared-limit-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&work);
    std::fs::create_dir_all(&work).unwrap();
    Setup { work, tools: Tools { claude: None, node: None, skills: PathBuf::new() }, stop: Stop::never() }
}

fn runs_of<'a>(
    setup: &'a Setup,
    agent: &'a SlowAgent,
    hub: &'a Hub,
    phase: &'static str,
    pool_usd: f64,
    tag: &str,
    count: usize,
) -> AgentRuns<'a> {
    let job: &'static _ = Box::leak(Box::new(test_job()));
    let place = ScanPlace { tools: &setup.tools, agent, job, work: &setup.work, stop: &setup.stop };
    let limits = Limits { phase, pool_usd, minute: Duration::from_secs(60), run_minutes: 5, phase_minutes: 45 };
    let mut runs = AgentRuns::new(place, limits, hub);
    for number in 0..count {
        let key = format!("{phase}-{number}");
        runs.ask(Ask { key: key.clone(), job: json!({ "kind": key }), prompt: format!("{tag} {key}"), schema: "{}", files: true });
    }
    runs
}

async fn answered(mut runs: AgentRuns<'_>, spent: &mut Spent) -> Result<usize, Halt> {
    let mut count = 0;
    while let Some(turn) = runs.next(spent).await? {
        if matches!(turn, Turn::Answered(_)) {
            count += 1;
        }
    }
    Ok(count)
}

#[tokio::test]
async fn runs_of_two_phases_together_never_pass_the_one_limit() {
    let setup = setup("limit");
    let agent = SlowAgent::new(false);
    let hub = Hub::new();
    let (mut hunt_spent, mut check_spent) = (Spent::default(), Spent::default());
    let hunt = runs_of(&setup, &agent, &hub, "hunt", 100.0, "hunt", 9);
    let check = runs_of(&setup, &agent, &hub, "check", 100.0, "check", 9);

    let (hunted, checked) = tokio::join!(answered(hunt, &mut hunt_spent), answered(check, &mut check_spent));

    assert_eq!((hunted.ok(), checked.ok()), (Some(9), Some(9)));
    assert_eq!(agent.most_at_once.load(Ordering::SeqCst), 6);
}

#[tokio::test]
async fn a_hub_with_a_higher_limit_lets_that_many_run_at_once() {
    let setup = setup("twelve");
    let agent = SlowAgent::new(false);
    let hub = Hub::with_limit(12);
    let (mut hunt_spent, mut check_spent) = (Spent::default(), Spent::default());
    let hunt = runs_of(&setup, &agent, &hub, "hunt", 100.0, "hunt", 9);
    let check = runs_of(&setup, &agent, &hub, "check", 100.0, "check", 9);

    let _ = tokio::join!(answered(hunt, &mut hunt_spent), answered(check, &mut check_spent));

    assert_eq!(agent.most_at_once.load(Ordering::SeqCst), 12);
}

#[tokio::test]
async fn each_phase_reports_only_what_its_own_runs_spent() {
    let setup = setup("own-spend");
    let agent = SlowAgent::new(false);
    let hub = Hub::new();
    let (mut hunt_spent, mut check_spent) = (Spent::default(), Spent::default());
    let hunt = runs_of(&setup, &agent, &hub, "hunt", 100.0, "hunt", 4);
    let check = runs_of(&setup, &agent, &hub, "check", 100.0, "check", 3);

    let _ = tokio::join!(answered(hunt, &mut hunt_spent), answered(check, &mut check_spent));

    assert_eq!((hunt_spent.used(), check_spent.used()), (4.0, 6.0));
}

#[tokio::test]
async fn two_phases_together_keep_the_budget_cap_and_the_share_hunt_leaves_for_check() {
    let setup = setup("cap");
    let agent = SlowAgent::new(true);
    let hub = Hub::new();
    let (mut hunt_spent, mut check_spent) = (Spent::default(), Spent::default());
    let hunt = runs_of(&setup, &agent, &hub, "hunt", 7.0, "hunt", 12);
    let check = runs_of(&setup, &agent, &hub, "check", 10.0, "check", 12);

    let _ = tokio::join!(answered(hunt, &mut hunt_spent), answered(check, &mut check_spent));

    let all = hunt_spent.used() + check_spent.used();
    assert!(all <= 10.0 + 1e-9, "the two phases spent {all} of a pool of 10");
    assert!(hunt_spent.used() <= 7.0 + 1e-9, "hunt spent {} of its 7", hunt_spent.used());
}

#[tokio::test]
async fn what_a_phase_spent_still_counts_for_the_other_after_the_first_has_ended() {
    let setup = setup("departed");
    let agent = SlowAgent::new(true);
    let hub = Hub::new();
    let (mut first_spent, mut second_spent) = (Spent::default(), Spent::default());
    let first = runs_of(&setup, &agent, &hub, "recon", 10.0, "recon", 1);
    let second = runs_of(&setup, &agent, &hub, "hunt", 10.0, "hunt", 12);

    let _ = answered(first, &mut first_spent).await;
    let _ = answered(second, &mut second_spent).await;

    let all = first_spent.used() + second_spent.used();
    assert!(all <= 10.0 + 1e-9, "the two spent {all} of a pool of 10");
}

#[tokio::test]
async fn a_refused_login_in_one_phase_ends_the_other_phase_too() {
    let setup = setup("signed-out");
    let agent = SlowAgent::new(false);
    let hub = Hub::new();
    let (mut hunt_spent, mut check_spent) = (Spent::default(), Spent::default());
    let hunt = runs_of(&setup, &agent, &hub, "hunt", 100.0, "sign-out", 1);
    let check = runs_of(&setup, &agent, &hub, "check", 100.0, "check", 8);

    let (hunted, checked) = tokio::join!(answered(hunt, &mut hunt_spent), answered(check, &mut check_spent));

    assert!(matches!(hunted, Err(Halt::Failed(_))));
    assert!(matches!(checked, Err(Halt::Failed(_))), "the other phase went on");
    assert!(agent.started.load(Ordering::SeqCst) < 9, "it started every run: {}", agent.started.load(Ordering::SeqCst));
}
