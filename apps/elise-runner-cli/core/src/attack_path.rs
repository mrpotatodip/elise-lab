use crate::cli_results::AttackPathStep;
use serde_json::Value;

const FIX_LABEL: &str = "Fix goes here";
const HARM_FALLBACK: &str = "The harm happens here";
const UNPROVEN_LABEL: &str = "Not proven yet";

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum CardType {
    Step,
    Fix,
    Harm,
    Unproven,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Card {
    pub kind: CardType,
    pub number: Option<usize>,
    pub label: String,
    pub place: Option<String>,
    pub stopped: bool,
    pub kind_label: Option<String>,
    pub fix_text: Option<String>,
}

fn kind_label(kind: &str) -> String {
    match kind {
        "entrypoint" => "where it starts".to_string(),
        "propagation" => "passed along".to_string(),
        "sink" => "where the harm happens".to_string(),
        other => other.to_lowercase(),
    }
}

fn plain_text(plain: Option<&Value>, key: &str) -> Option<String> {
    plain?.get(key)?.as_str().map(str::to_string)
}

pub fn cards_of(status: &str, path: Option<&Value>, plain: Option<&Value>) -> Vec<Card> {
    let steps = path.and_then(|raw| serde_json::from_value::<Vec<AttackPathStep>>(raw.clone()).ok());
    let Some(path) = steps.filter(|steps| !steps.is_empty()) else {
        return Vec::new();
    };
    let unproven = status == "needs_validation";
    let fix_at = if unproven { None } else { path.iter().position(|step| step.fix == Some(true)) };
    let mut cards = Vec::new();
    for (index, step) in path.iter().enumerate() {
        let place = format!("{}:{}", step.file, step.line);
        cards.push(Card {
            kind: CardType::Step,
            number: None,
            label: step.label.clone(),
            place: Some(place.clone()),
            stopped: false,
            kind_label: Some(kind_label(&step.kind)),
            fix_text: None,
        });
        if fix_at == Some(index) {
            cards.push(Card {
                kind: CardType::Fix,
                number: None,
                label: FIX_LABEL.to_string(),
                place: Some(place),
                stopped: false,
                kind_label: None,
                fix_text: plain_text(plain, "fix").filter(|text| !text.is_empty()),
            });
        }
    }
    let harm = plain_text(plain, "what_happens").unwrap_or_else(|| HARM_FALLBACK.to_string());
    cards.push(Card {
        kind: if unproven { CardType::Unproven } else { CardType::Harm },
        number: None,
        label: if unproven { UNPROVEN_LABEL.to_string() } else { harm },
        place: None,
        stopped: false,
        kind_label: None,
        fix_text: None,
    });
    let fix_card = cards.iter().position(|card| card.kind == CardType::Fix);
    let last = cards.len() - 1;
    for (index, card) in cards.iter_mut().enumerate() {
        card.number = (index != last).then_some(index + 1);
        card.stopped = fix_card.is_some_and(|fix| index > fix);
    }
    cards
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn kind_name(kind: CardType) -> &'static str {
        match kind {
            CardType::Step => "step",
            CardType::Fix => "fix",
            CardType::Harm => "harm",
            CardType::Unproven => "unproven",
        }
    }

    #[test]
    fn the_cards_match_every_case_of_the_shared_fixture() {
        let text = include_str!("../../../../packages/contracts/fixtures/attack-path-cards/cases.json");
        let shared: Value = serde_json::from_str(text).unwrap();
        let cases = shared["cases"].as_array().unwrap();
        assert!(!cases.is_empty());
        for case in cases {
            let input = &case["input"];
            let state = input["state"].as_str().unwrap();
            let plain = (!input["plain"].is_null()).then(|| input["plain"].clone());

            let cards = cards_of(state, Some(&input["attackPath"]), plain.as_ref());

            let seen: Vec<Value> = cards
                .iter()
                .map(|card| {
                    let mut seen = json!({ "type": kind_name(card.kind), "number": card.number, "label": card.label, "place": card.place, "stopped": card.stopped });
                    match card.kind {
                        CardType::Step => seen["kindLabel"] = json!(card.kind_label),
                        CardType::Fix => seen["fixText"] = json!(card.fix_text),
                        _ => {}
                    }
                    seen
                })
                .collect();
            let expected: Vec<Value> = case["cards"]
                .as_array()
                .unwrap()
                .iter()
                .cloned()
                .map(|mut card| {
                    if let Some(label) = card["kindLabel"].as_str().map(str::to_lowercase) {
                        card["kindLabel"] = json!(label);
                    }
                    card
                })
                .collect();
            assert_eq!(seen, expected, "{}", case["name"]);
        }
    }
}
