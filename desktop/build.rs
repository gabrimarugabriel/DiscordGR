fn main() {
    println!("cargo:rerun-if-changed=nitegr.rc");
    println!("cargo:rerun-if-changed=nitegr.ico");
    println!("cargo:rerun-if-changed=../shell/connect.html");
    embed_resource::compile("nitegr.rc", embed_resource::NONE).manifest_optional().unwrap();
}
