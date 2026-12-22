use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

pub fn lsof(home: &Path, paths: &[PathBuf]) {
    let stub = home.join("lsof");
    fs::write(
        &stub,
        r#"#!/bin/sh
[ "$1" = -t ] || [ "$2" = -t ] && exit 1
[ "$*" = "-nP -a -p 72 -Fn" ] || exit 2
/bin/cat "$HOME/open"
"#,
    )
    .unwrap();
    fs::set_permissions(stub, fs::Permissions::from_mode(0o700)).unwrap();
    fs::write(
        home.join("open"),
        paths
            .iter()
            .map(|p| format!("n{}\n", p.display()))
            .collect::<String>(),
    )
    .unwrap();
}
