use elise_runner_core::attack_path::{Card, CardType};

const FIX_TEXT_MAX: usize = 60;
const FIX_TEXT_FALLBACK: &str = "where the fix goes";
const BADGE_GAP: usize = 3;
const GREEN: &str = "\u{1b}[32m";
const RED: &str = "\u{1b}[31m";
const RESET: &str = "\u{1b}[0m";

#[derive(Clone, Copy)]
pub struct Look {
    pub ascii: bool,
    pub color: bool,
}

struct Marks {
    step: &'static str,
    fix: &'static str,
    stopped: &'static str,
    harm: &'static str,
    solid: &'static str,
    dotted: &'static str,
    dot: &'static str,
}

const FANCY: Marks = Marks { step: "●", fix: "◆", stopped: "○", harm: "✖", solid: "│", dotted: "┊", dot: "·" };
const ASCII: Marks = Marks { step: "*", fix: "+", stopped: "o", harm: "x", solid: "|", dotted: ":", dot: "-" };

fn shortened(text: &str) -> String {
    if text.chars().count() > FIX_TEXT_MAX {
        format!("{}…", text.chars().take(FIX_TEXT_MAX).collect::<String>())
    } else {
        text.to_string()
    }
}

fn mark_of(card: &Card, marks: &Marks) -> &'static str {
    match card.kind {
        CardType::Fix => marks.fix,
        CardType::Harm => marks.harm,
        CardType::Unproven => "?",
        CardType::Step if card.stopped => marks.stopped,
        CardType::Step => marks.step,
    }
}

fn badge_of(card: &Card) -> Option<&'static str> {
    match card.kind {
        CardType::Fix => Some("changed"),
        CardType::Step if card.stopped => Some("Stopped"),
        _ => None,
    }
}

fn painted(text: String, color: Option<&str>, look: Look) -> String {
    match color {
        Some(code) if look.color => format!("{code}{text}{RESET}"),
        _ => text,
    }
}

pub fn render(cards: &[Card], look: Look) -> String {
    let marks = if look.ascii { &ASCII } else { &FANCY };
    let mut out = String::from("How it happens\n\n");
    if cards.is_empty() {
        out.push_str("  No Attack path for this Finding\n");
        return out;
    }
    let fix_at = cards.iter().position(|card| card.kind == CardType::Fix);
    let solid_until = fix_at.unwrap_or(cards.len());
    let rail = |index: usize| if index <= solid_until { marks.solid } else { marks.dotted };
    let width = cards.iter().filter(|card| badge_of(card).is_some()).map(|card| card.label.chars().count()).max().unwrap_or(0);
    let last = cards.len() - 1;
    for (index, card) in cards.iter().enumerate() {
        let color = match card.kind {
            CardType::Fix => Some(GREEN),
            CardType::Harm => Some(RED),
            _ => None,
        };
        let head = match card.kind {
            CardType::Harm => format!("{}  What goes wrong", mark_of(card, marks)),
            _ => format!("{}  {}", mark_of(card, marks), card.label),
        };
        out.push_str("  ");
        out.push_str(&painted(head, color, look));
        if let Some(badge) = badge_of(card) {
            let pad = width + BADGE_GAP - card.label.chars().count();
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
