# Unproven findings, pass/fail gates and accuracy evidence in AI code security tools

Research for #1004 (map #1003). Primary sources, read 2026-12-16. Vendor numbers are the vendor's own claims unless noted.

## 1. Separating unproven from proven

| Tool | How it separates | Source |
| --- | --- | --- |
| XBOW | Two classes. A "vulnerability" was validated by exploitation and has reproduction steps and evidence. An "informational finding" could not be definitively exploited. | [docs](https://docs.xbow.com/console/guidance/interpreting-results/) |
| Claude Security plugin | Unverified candidates do not reach the report: independent verifiers try to disprove each one. A finding carries severity and confidence, and its confidence cannot exceed what verification earned. A revision stamp records how thoroughly the run was verified, computed in code. | [README](https://github.com/anthropics/claude-plugins-official/blob/main/plugins/claude-security/README.md) |
| Claude Security plugin, triage job | Rejected findings stay visible under "Not validated". | [docs](https://code.claude.com/docs/en/claude-security) |
| Claude Code Review | A verification step drops false positives before posting. Levels are Important, Nit, Pre-existing. | [docs](https://code.claude.com/docs/en/code-review), [PR docs](https://code.claude.com/docs/en/code-review-pull-requests) |
| claude-code-security-review action | The prompt scores confidence and says not to report below 0.7. A second model pass excludes findings. | [prompts.py](https://github.com/anthropics/claude-code-security-review/blob/main/claudecode/prompts.py), [findings_filter.py](https://github.com/anthropics/claude-code-security-review/blob/main/claudecode/findings_filter.py) |
| Codex Security | Tries to validate in a sandbox "where possible". The docs separate a code path established by reading source from a runtime demonstration, and ask to state what still depends on runtime. | [launch](https://openai.com/index/codex-security-now-in-research-preview), [FAQ](https://learn.chatgpt.com/docs/security/faq) |
| SonarQube (not AI, useful model) | "Security Hotspot" (needs human review) is a different type from "Vulnerability". Hotspot statuses: To review, Acknowledged, Fixed, Safe. | [docs](https://docs.sonarsource.com/sonarqube-server/user-guide/security-hotspots) |
| SARIF 2.1.0 (standard) | `kind` has `fail`, `review` (a human must decide) and `open` (not enough information), apart from severity `level`. A `level` other than `none` requires `kind` = `fail`, and `rank` only means something for `fail`. | [spec 3.27](https://docs.oasis-open.org/sarif/sarif/v2.1.0/os/sarif-v2.1.0-os.html) |

## 2. Effect on a pass/fail gate

- **Claude Security GitHub Action** has the most explicit policy ([CI.md](https://github.com/anthropics/claude-plugins-official/blob/main/plugins/claude-security/CI.md)):
  - `fail_on` is `confident-high`, `high` (default), `medium`, `any` or `never`. `confident-high` counts only CRITICAL or HIGH findings of high confidence, and the docs warn that it passes a real one of medium or low confidence.
  - An unverified report, or a scan that lost agents, fails the job under every value except `never`. A failed scan or one below the requested effort fails even under `never`.
  - A finding commented by an earlier run can still count when a later run neither reports it again nor finds it fixed.
  - Flaws judged older than the pull request do not fail the job by themselves.
- **Claude Code Review** never blocks by itself: the check concludes neutral. It publishes severity counts that your own CI can gate on, and says a missing count means "no verdict", not zero ([docs](https://code.claude.com/docs/en/code-review-pull-requests)).
- **claude-code-security-review action** outputs a findings count and a results file ([README](https://github.com/anthropics/claude-code-security-review), [action.yml](https://github.com/anthropics/claude-code-security-review/blob/main/action.yml)). I saw no fail-on-findings input. A scan error is logged as a warning and can yield a count of 0.
- **Semgrep**: maturity is set per rule. Monitor (not shown to developers), Comment, Block (exit code 1). New rulesets start in Monitor. Rules also carry High/Medium/Low confidence ([docs](https://docs.semgrep.dev/semgrep-code/policies)).
- **GitHub code scanning**: by default the check fails on severity `error`, `critical` or `high`; the threshold is configurable ([docs](https://docs.github.com/en/code-security/code-scanning/managing-code-scanning-alerts/triaging-code-scanning-alerts-in-pull-requests)). Precision acts earlier: the default CodeQL suite holds the highly precise queries, and `security-extended` adds less precise ones ([suites](https://docs.github.com/en/code-security/code-scanning/managing-your-code-scanning-configuration/codeql-query-suites), [`@precision`](https://codeql.github.com/docs/writing-codeql-queries/metadata-for-codeql-queries/)).
- **SonarQube**: the default gate requires that all new hotspots are *reviewed*, not that there are none ([docs](https://docs.sonarsource.com/sonarqube-server/quality-standards-administration/managing-quality-gates/introduction-to-quality-gates)). Unproven items block until a person decides.
- **Snyk Code** (rule-based baseline): exit 1 on findings, filtered by `--severity-threshold` ([docs](https://docs.snyk.io/developer-tools/snyk-cli/commands/code-test)). **Strix**: exit 2 on findings at or above `--fail-on`; that page states no validation condition ([docs](https://docs.strix.ai/integrations/ci-cd)).

## 3. Published accuracy evidence

- **Semgrep** publishes metric definitions and method: 96% human agreement on false-positive calls and 60% fewer findings (3,500+ customers, 6.5M+ findings, as of 2025-08-21), plus an internal review by security engineers on 2,000+ findings. It states the figure does not mean all false positives are caught ([metrics](https://docs.semgrep.dev/semgrep-assistant/metrics)).
- **Codex Security** reports relative improvements from its beta: false positive rates down more than 50%, over-reported severity down more than 90%. The announcement gives no absolute rate ([launch](https://openai.com/index/codex-security-now-in-research-preview)).
- **Claude Code Security** announced 500+ vulnerabilities found in open source and a confidence rating per finding; the page gives no false-positive rate ([announcement](https://www.anthropic.com/news/claude-code-security)).
- **GitHub Copilot Autofix** (fixes, not detection) describes its harness: 2,300+ alerts, fixes applied unedited, rescanned and tested, several runs per evaluation. The card gives no success rate ([card](https://docs.github.com/en/code-security/responsible-use/responsible-use-autofix-code-scanning)).
- **OWASP Benchmark** is the public scored test suite, with expected true and false results per case and scorecard generators ([project](https://owasp.org/www-project-benchmark/), [utils](https://github.com/OWASP-Benchmark/BenchmarkUtils)).

## 4. Repeatability evidence

- Anthropic says it plainly: two scans of the same code can surface different findings ([docs](https://code.claude.com/docs/en/claude-security)); severity and confidence can change between runs ([CI.md](https://github.com/anthropics/claude-plugins-official/blob/main/plugins/claude-security/CI.md)); hosted scans are "stochastic by design", and dismissals carry over to later matches ([support](https://support.claude.com/en/articles/14661296-use-claude-security)).
- GitHub says Autofix is non-deterministic ([card](https://docs.github.com/en/code-security/responsible-use/responsible-use-autofix-code-scanning)).
- **Snyk VulnBench JS 1.0** (Snyk authors, own product is the reference set): 300 runs, 5 per task. Findings matching the reference recurred in all 5 runs 84.8% of the time (134/158). Of 161 unmatched findings, 49.7% appeared once and 13.7% in all 5 ([paper](https://arxiv.org/html/2606.15762v1)).
- **Harness LLMScanBench Q3 2026** (vendor comparing with its own scanner): three runs of one model on unchanged code gave recall of 16.0%, 30.0%, 18.8% on Juice Shop and 16.2%, 19.7%, 35.5% on WebGoat ([post](https://www.harness.io/blog/llmscanbench-q3-2026-choosing-the-right-approach-for-ai-vulnerability-discovery)).

## Takeaways for the map (inference, not sourced fact)

1. Proof status, severity and confidence are three separate axes. Folding them into one number hides why something counts.
2. Gates vary: proof-only (XBOW reporting), threshold with an optional confidence filter (Claude Security), human review required (SonarQube). Each should say what happens to an unproven item.
3. A failed, partial or unverified scan should not read as a pass.
4. Carrying earlier findings and decisions forward is how tools soften run-to-run variation; none read here claims identical output.
5. I found no AI scanner vendor page publishing a repeat-run rate for its own product on its current model. Publishing one (same commit, N runs, share of findings and of gate results that agree) would be a distinct piece of evidence. This search was not exhaustive.

## Limits

Aikido, ZeroPath, Corgea, Endor and DeepSec gating docs were not verified. Pages change; several quotes were read through a summarising fetch tool.
