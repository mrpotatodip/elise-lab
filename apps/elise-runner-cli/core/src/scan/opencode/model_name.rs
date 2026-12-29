pub(super) struct ModelName<'a> {
    provider: Option<&'a str>,
    base: &'a str,
    effort: Option<&'a str>,
}

impl<'a> ModelName<'a> {
    pub(super) fn parse(text: &'a str) -> ModelName<'a> {
        let (base, effort) = match text.split_once('#') {
            Some((base, effort)) => (base, Some(effort)),
            None => (text, None),
        };
        ModelName { provider: base.split_once('/').map(|(provider, _)| provider), base, effort }
    }

    pub(super) fn provider(&self) -> &'a str {
        self.provider.unwrap_or("its provider")
    }

    pub(super) fn without_effort(&self) -> &'a str {
        self.base
    }

    pub(super) fn with_effort(&self, default: &str) -> String {
        format!("{}#{}", self.base, self.effort.unwrap_or(default))
    }
}
