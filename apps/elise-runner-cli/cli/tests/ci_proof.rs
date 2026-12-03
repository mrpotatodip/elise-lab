#[test]
#[cfg(windows)]
fn deliberate_windows_failure() {
    panic!("deliberate Windows failure, to show the check job blocks the merge");
}
