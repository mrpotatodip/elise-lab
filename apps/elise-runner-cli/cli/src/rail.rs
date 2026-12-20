use elise_runner_core::attack_path::{Card, CardType};

pub const HEADING: &str = "How it happens";
pub const HARM_LABEL: &str = "What goes wrong";
pub const FIX_BADGE: &str = "changed";
pub const STOPPED_BADGE: &str = "Stopped";
const FIX_TEXT_MAX: usize = 60;
const FIX_TEXT_FALLBACK: &str = "where the fix goes";
const BADGE_GAP: usize = 3;
const GREEN: &str = "\u{1b}[32m";
const RED: &str = "\u{1b}[31m";
const RESET: &str = "\u{1b}[0m";

#[derive(Clone, Copy, PartialEq)]
pub enum Look {
    Color,
    Plain,
}

struct Marks {
    step: &'static str,
    fix: &'static str,
    stopped: &'static str,
    harm: &'static str,
    unproven: &'static str,
    solid: &'static str,
    dotted: &'static str,
    dot: &'static str,
}

const FANCY: Marks = Marks { step: "●", fix: "◆", stopped: "○", harm: "✖", unproven: "?", solid: "│", dotted: "┊", dot: "·" };
const ASCII: Marks = Marks { step: "*", fix: "+", stopped: "o", harm: "x", unproven: "?", solid: "|", dotted: ":", dot: "-" };

struct Style {
    mark: &'static str,
    color: Option<&'static str>,
    badge: Option<&'static str>,
}

fn style_of(card: &Card, marks: &Marks) -> Style {
    match card.kind {
        CardType::Fix => Style { mark: marks.fix, color: Some(GREEN), badge: Some(FIX_BADGE) },
        CardType::Harm => Style { mark: marks.harm, color: Some(RED), badge: None },
        CardType::Unproven => Style { mark: marks.unproven, color: None, badge: None },
        CardType::Step if card.stopped => Style { mark: marks.stopped, color: None, badge: Some(STOPPED_BADGE) },
        CardType::Step => Style { mark: marks.step, color: None, badge: None },
    }
}

fn shortened(text: &str) -> String {
    if text.chars().count() <= FIX_TEXT_MAX {
        return text.to_string();
    }
    let cut: String = text.chars().take(FIX_TEXT_MAX).collect();
    let ends_a_word = text.chars().nth(FIX_TEXT_MAX).is_some_and(char::is_whitespace);
    let at_word = match cut.rfind(char::is_whitespace) {
        Some(space) if !ends_a_word => &cut[..space],
        _ => cut.as_str(),
    };
    format!("{}…", at_word.trim_end_matches(|c: char| c.is_whitespace() || c.is_ascii_punctuation()))
}

fn painted(text: String, color: Option<&str>, look: Look) -> String {
    match color {
        Some(code) if look == Look::Color => format!("{code}{text}{RESET}"),
        _ => text,
    }
}

struct Shown<'a> {
    card: &'a Card,
    title: &'a str,
}

fn cards_with_the_fix_in_its_steps_place(cards: &[Card]) -> Vec<Shown<'_>> {
    let fix_at = cards.iter().position(|card| card.kind == CardType::Fix);
    let mut shown = Vec::new();
    for (index, card) in cards.iter().enumerate() {
        if fix_at == Some(index + 1) {
            continue;
        }
        let title = match card.kind {
            CardType::Harm => HARM_LABEL,
            CardType::Fix => index.checked_sub(1).map_or(card.label.as_str(), |step| cards[step].label.as_str()),
            _ => card.label.as_str(),
        };
        shown.push(Shown { card, title });
    }
    shown
}

pub fn render(cards: &[Card], look: Look) -> String {
    let marks = if look == Look::Plain { &ASCII } else { &FANCY };
    let mut out = format!("{HEADING}\n\n");
    if cards.is_empty() {
        out.push_str("  No Attack path for this Finding\n");
        return out;
    }
    let shown = cards_with_the_fix_in_its_steps_place(cards);
    let fix_at = shown.iter().position(|item| item.card.kind == CardType::Fix);
    let solid_until = fix_at.unwrap_or(shown.len());
    let rail = |index: usize| if index <= solid_until { marks.solid } else { marks.dotted };
    let width =
        shown.iter().filter(|item| style_of(item.card, marks).badge.is_some()).map(|item| item.title.chars().count()).max().unwrap_or(0);
    let last = shown.len() - 1;
    for (index, Shown { card, title }) in shown.iter().enumerate() {
        let style = style_of(card, marks);
        out.push_str("  ");
        out.push_str(&painted(format!("{}  {title}", style.mark), style.color, look));
        if let Some(badge) = style.badge {
            let pad = width + BADGE_GAP - title.chars().count();
            out.push_str(&format!("{}{badge}", " ".repeat(pad)));
        }
        out.push('\n');
        match card.kind {
            CardType::Harm => out.push_str(&format!("     {}\n", card.label)),
            CardType::Unproven => {}
            _ => {
                let lead = match card.kind {
                    CardType::Fix => card.fix_text.as_deref().map(shortened).unwrap_or_else(|| FIX_TEXT_FALLBACK.to_string()),
                    _ => card.kind_label.clone().unwrap_or_default(),
                };
                let place = card.place.as_deref().unwrap_or_default();
                out.push_str(&format!("  {}  {lead} {} {place}\n", rail(index), marks.dot));
            }
        }
        if index != last {
            out.push_str(&format!("  {}\n", rail(index + 1)));
        }
    }
    let mut legend = format!("  {} step", marks.step);
    if fix_at.is_some() {
        legend.push_str(&format!("  {} fix  {} stopped by the fix", marks.fix, marks.stopped));
    }
    out.push_str(&format!("\n{legend}\n"));
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    #[test]
    fn the_words_match_the_ones_the_dashboard_graph_uses() {
        let text = include_str!("../../../../packages/contracts/fixtures/attack-path-cards/cases.json");
        let shared: Value = serde_json::from_str(text).unwrap();

        let ours = json!({ "heading": HEADING, "harmLabel": HARM_LABEL, "fixBadge": FIX_BADGE, "stoppedBadge": STOPPED_BADGE });

        assert_eq!(shared["words"], ours);
    }

    #[test]
    fn a_cut_that_already_ends_a_word_keeps_that_word() {
        let text = format!("{} abcd next", "x".repeat(55));

        assert_eq!(shortened(&text), format!("{} abcd…", "x".repeat(55)));
    }
}
