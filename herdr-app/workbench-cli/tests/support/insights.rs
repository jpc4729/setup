use serde_json::{Value, json};
use std::path::Path;
use std::process::Command;

pub fn run(home: &Path, mut request: Value) -> Value {
    if request["op"].is_null() {
        request["op"] = json!("insights");
    }
    let out = Command::new(env!("CARGO_BIN_EXE_workbench-search"))
        .env_clear()
        .env("HOME", home)
        .env("PATH", home)
        .arg(request.to_string())
        .output()
        .unwrap();
    assert!(out.status.success() && out.stderr.is_empty());
    assert!(out.stdout.len() <= 64 * 1024);
    serde_json::from_slice(&out.stdout).unwrap()
}
