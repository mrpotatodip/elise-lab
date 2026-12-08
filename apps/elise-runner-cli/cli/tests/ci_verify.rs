#[test]
fn passes_but_trips_clippy() {
    let items = vec![1];
    let empty = items.len() == 0;
    assert!(!empty);
}
