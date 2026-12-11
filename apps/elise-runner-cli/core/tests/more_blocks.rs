use std::path::PathBuf;
use std::process::Command;

fn skill() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../elise-engine-api/skills/security-audit")
}

fn picked(name: &str, pack: &str) -> Option<String> {
    let dir = std::env::temp_dir().join(format!("eliselab-more-blocks-{}-{name}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let (pack_file, more_file) = (dir.join("group-1.md"), dir.join("group-1.more.md"));
    std::fs::write(&pack_file, pack).unwrap();
    let run = Command::new("node")
        .arg(skill().join("pick-more-blocks.cjs"))
        .arg(&pack_file)
        .arg(&more_file)
        .output()
        .expect("node must be installed");
    assert!(run.status.success(), "{}", String::from_utf8_lossy(&run.stderr));
    let text = std::fs::read_to_string(&more_file).ok();
    let _ = std::fs::remove_dir_all(dir);
    text
}

#[test]
fn a_group_whose_code_uses_the_words_of_a_block_gets_that_block() {
    let text =
        picked("used", "## src/checkout.ts\nconst total = price * quantity;\nfunction checkout(quote) { return tax(quote, currency); }\n")
            .unwrap();

    assert!(text.contains("Server recomputation of price and quote at commit"), "{text}");
    assert!(!text.contains("Atomic benefit redemption"), "{text}");
}

#[test]
fn a_group_whose_code_uses_no_words_of_any_block_gets_none() {
    assert_eq!(picked("unused", "## src/a.ts\nexport const answer = 42;\n"), None);
}
