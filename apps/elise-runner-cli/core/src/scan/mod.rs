// Running a scan on this computer. A loop asks Elise for work every few seconds. When a
// scan was started on this runner, it clones the repository, runs `claude` with the
// person's own login (their Claude subscription), and sends back what the agent wrote.

mod agent;
mod agent_runs;
mod answer;
mod audit;
mod candidates;
mod changed_lines;
mod check;
mod checker_prompt;
mod checks;
mod chosen_agent;
mod claude_code;
mod clone;
mod control;
mod critic;
mod cross_check;
mod details;
mod diff_scope;
mod early_check;
mod facts;
#[cfg(test)]
mod fake_agent;
mod files;
mod fixes;
mod hub;
mod hunt;
mod hunt_answer;
mod hunter_prompt;
mod identity;
mod job;
mod kept_answers;
mod lead_code;
mod leads;
mod markdown;
mod merge;
mod model;
mod open_checks;
mod opencode;
mod partial;
mod phases;
mod recon;
mod recon_prompt;
mod replay;
#[cfg(test)]
mod replay_tests;
mod report;
mod reruns;
mod resume;
mod reuse;
mod route_map;
mod runner_phase;
mod runs;
mod saved;
#[cfg(test)]
mod shared_limit_tests;
mod skill_text;
mod spend;
#[cfg(test)]
mod tests;
mod tools;
mod untrusted;
mod verify;

pub use chosen_agent::opencode_is_chosen;
pub use claude_code::claude_code_ready;
pub(crate) use claude_code::{claude_command, lacking_options};
pub use control::{EndedJob, Event, OnEvent, OnScanEvent, Stop, Stopper, STOPPED};
pub use cross_check::{claim_cross_check, run_cross_check, CrossCheckJob, CrossClaimed};
pub use job::{claim, claim_scan, run_job, work_loop, Claimed, FindTools, Job, JobEnd, POLL_EVERY};
pub use model::{own_model, CLAUDE_DEFAULT};
pub use phases::run_label;
pub use replay::{replay, saved_candidates, Replay, Replayed};
pub use resume::{check_kept, refused};
pub use saved::{kept_folders, remove_kept, work_folder, KeptFolder, NotRemoved, KEPT_DAYS};
pub(crate) use tools::start_when_free;
pub use tools::Tools;
