use crate::line::Line;
use serde_json::{json, Map, Value};

pub const SHORT: &str = "short";

pub struct Names {
    pub all: &'static [&'static str],
    pub short: &'static [&'static str],
}

#[derive(Debug, Default, PartialEq)]
pub struct Shape {
    fields: Option<Vec<String>>,
    limit: Option<usize>,
}

pub struct Cut {
    total: usize,
    truncated: bool,
}

pub fn parse(line: &Line, json: bool, names: &Names) -> Result<Shape, String> {
    let fields = match line.value("--fields") {
        None => None,
        Some(_) if !json => return Err("`--fields` goes with `--json`: plain text has its own columns".to_string()),
        Some(text) => Some(fields_of(text, names)?),
    };
    let limit = match line.value("--limit") {
        None => None,
        Some(text) => match text.parse::<usize>() {
            Ok(count) if count >= 1 => Some(count),
            _ => return Err("`--limit` takes a whole number from 1 up".to_string()),
        },
    };
    Ok(Shape { fields, limit })
}

fn fields_of(text: &str, names: &Names) -> Result<Vec<String>, String> {
    let mut chosen = Vec::new();
    for name in text.split(',').map(str::trim) {
        if name == SHORT {
            chosen.extend(names.short.iter().map(|name| name.to_string()));
        } else if names.all.contains(&name) {
            chosen.push(name.to_string());
        } else {
            return Err(format!(
                "`{name}` is not a field. Known fields: {}, or `{SHORT}` for {}",
                names.all.join(", "),
                names.short.join(", ")
            ));
        }
    }
    Ok(chosen)
}

impl Shape {
    pub fn is_set(&self) -> bool {
        self.fields.is_some() || self.limit.is_some()
    }

    pub fn cut<T>(&self, items: &mut Vec<T>) -> Option<Cut> {
        let limit = self.limit?;
        let total = items.len();
        items.truncate(limit);
        Some(Cut { total, truncated: total > limit })
    }

    pub fn pick(&self, item: Value) -> Value {
        match (&self.fields, item) {
            (Some(fields), Value::Object(object)) => {
                let kept: Map<String, Value> = object.into_iter().filter(|(name, _)| fields.contains(name)).collect();
                Value::Object(kept)
            }
            (_, item) => item,
        }
    }
}

pub fn with_cut(mut fields: Value, cut: Option<Cut>) -> Value {
    if let (Some(cut), Value::Object(object)) = (cut, &mut fields) {
        object.insert("total".into(), json!(cut.total));
        object.insert("truncated".into(), json!(cut.truncated));
    }
    fields
}
