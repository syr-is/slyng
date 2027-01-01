//! Hashes the sources, so that a built component can say what it was built from and the check can
//! tell a stale one from a fresh one. `codegen/build.mjs` calculates the same.

use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

fn files(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            files(&path, out);
        } else {
            out.push(path);
        }
    }
}

fn main() {
    let root = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let mut list = vec![root.join("Cargo.toml")];
    for dir in ["src", "wit"] {
        files(&root.join(dir), &mut list);
    }
    let mut named: Vec<(String, PathBuf)> = list
        .into_iter()
        .map(|path| {
            let name = path.strip_prefix(&root).unwrap().to_string_lossy();
            (name.replace('\\', "/"), path)
        })
        .collect();
    named.sort();
    let mut hash = Sha256::new();
    for (name, path) in named {
        hash.update(name.as_bytes());
        hash.update([0]);
        hash.update(std::fs::read(path).unwrap());
        hash.update([0]);
    }
    let hex: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    println!("cargo:rustc-env=SLYNG_BOT_CORE_HASH={hex}");
    for path in ["Cargo.toml", "src", "wit"] {
        println!("cargo:rerun-if-changed={path}");
    }
}
