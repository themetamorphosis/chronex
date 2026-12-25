//! With the feature `bundled`: lists the files of `web/dist`, so that they end up inside the program.

use std::{env, fs, path::Path};

fn main() {
    println!("cargo::rerun-if-changed=build.rs");
    // The downloads are built on the system they are for, so this is Windows when the program is for Windows.
    #[cfg(windows)]
    {
        println!("cargo::rerun-if-changed=chronex.ico");
        let mut resource = winresource::WindowsResource::new();
        resource.set_icon("chronex.ico").set("ProductName", "chronex").set("FileDescription", "chronex");
        resource.compile().expect("The icon couldn't be put into the program");
    }
    if env::var_os("CARGO_FEATURE_BUNDLED").is_none() {
        return;
    }
    let page = Path::new(&env::var("CARGO_MANIFEST_DIR").unwrap()).join("../../web/dist");
    println!("cargo::rerun-if-changed={}", page.display());
    let mut files = Vec::new();
    find(&page, "", &mut files);
    assert!(files.iter().any(|(name, _)| name == "index.html"), "Build the page first: npm --prefix web run build");
    let list: String = files.iter().map(|(name, file)| format!("({name:?}, include_bytes!({file:?})),\n")).collect();
    let out = Path::new(&env::var("OUT_DIR").unwrap()).join("page.rs");
    fs::write(out, format!("&[\n{list}]")).unwrap();
}

/// The names are as in the address, with `/` on every system.
fn find(folder: &Path, inside: &str, files: &mut Vec<(String, String)>) {
    for entry in fs::read_dir(folder).into_iter().flatten().map(Result::unwrap) {
        let name = format!("{inside}{}", entry.file_name().to_str().unwrap());
        match entry.path() {
            path if path.is_dir() => find(&path, &format!("{name}/"), files),
            path => files.push((name, path.to_str().unwrap().to_string())),
        }
    }
}
