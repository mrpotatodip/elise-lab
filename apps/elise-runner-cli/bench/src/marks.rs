#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Share {
    pub got: usize,
    pub of: usize,
}

pub(crate) fn share(got: usize, of: usize) -> Option<Share> {
    (of > 0).then_some(Share { got, of })
}

pub(crate) fn most_common<'a>(statuses: impl Iterator<Item = &'a str>) -> Option<(&'a str, usize)> {
    let mut counts: std::collections::BTreeMap<&str, usize> = Default::default();
    statuses.for_each(|status| *counts.entry(status).or_default() += 1);
    counts.into_iter().max_by_key(|(_, count)| *count)
}

pub(crate) fn percent(share: Share) -> String {
    format!("{}% ({} of {})", share.got * 100 / share.of, share.got, share.of)
}

pub(crate) fn meets(share: Share, mark: usize) -> bool {
    share.got * 100 >= share.of * mark
}

pub(crate) fn mark_line(name: &str, share: Option<Share>, mark: usize) -> String {
    match share {
        Some(share) => {
            let result = if meets(share, mark) { "PASS" } else { "FAIL" };
            format!("{result}  {name}: {}, mark {mark}%", percent(share))
        }
        None => format!("  --  {name}: not measured, mark {mark}%"),
    }
}
