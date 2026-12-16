use std::path::PathBuf;

#[derive(Debug, Clone, PartialEq)]
pub enum Event {
    Claimed { scan_id: String, repo: String, model: String, cap_usd: f64 },
    PhaseStarted { phase: String },
    PhaseEnded { phase: String, cost_usd: Option<f64>, pool_left_usd: f64 },
    Finding { fingerprint: String, verdict: String, severity: Option<String> },
    RepairStarted,
    ResultSent { sent: bool },
    StoppedFromElise { repo: String, kept: Option<PathBuf> },
    Ended { ok: bool, repo: String, message: String, kept: Option<PathBuf>, job: EndedJob },
}

#[derive(Debug, Clone, PartialEq)]
pub enum EndedJob {
    Scan,
    CrossCheck(Option<CrossCheckTally>),
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CrossCheckTally {
    pub findings_sent: usize,
    pub findings_judged: usize,
    pub findings_without_verdict: usize,
    pub verdicts: VerdictCounts,
    pub left_out: Vec<LeftOut>,
    #[serde(flatten)]
    pub saved: Option<Saved>,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Saved {
    pub stored: usize,
    pub downgraded: usize,
    pub dropped: usize,
}

#[derive(Debug, Clone, Default, PartialEq, serde::Serialize)]
pub struct VerdictCounts {
    pub confirmed: usize,
    pub mitigated: usize,
    pub unverified: usize,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct LeftOut {
    pub reason: &'static str,
    pub count: usize,
}

pub type OnEvent<'a> = &'a (dyn Fn(Event) + Send + Sync);

pub type OnScanEvent<'a> = &'a (dyn Fn(&str, Event) + Send + Sync);

pub struct Stopper(tokio::sync::watch::Sender<bool>);

#[derive(Clone)]
pub struct Stop(tokio::sync::watch::Receiver<bool>);

pub const STOPPED: &str = "The Scan ended because the Runner was stopped (Ctrl-C or a stop signal) while it ran. The agent was stopped and its log so far is attached; the work folder on the Runner's computer keeps what the Scan wrote. Start the scan again.";

impl Stopper {
    pub fn new() -> (Stopper, Stop) {
        let (sender, receiver) = tokio::sync::watch::channel(false);
        (Stopper(sender), Stop(receiver))
    }

    pub fn stop(&self) {
        self.0.send_replace(true);
    }
}

impl Stop {
    pub fn never() -> Stop {
        Stopper::new().1
    }

    pub fn is_stopped(&self) -> bool {
        *self.0.borrow()
    }

    pub async fn stopped(&self) {
        let mut receiver = self.0.clone();
        if receiver.wait_for(|stopped| *stopped).await.is_err() {
            std::future::pending::<()>().await;
        }
    }
}
