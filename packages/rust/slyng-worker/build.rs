//! Compiles the gRPC contract without needing `protoc` installed.

fn main() -> Result<(), Box<dyn std::error::Error>> {
    println!("cargo:rerun-if-changed=../../proto/worker.proto");
    let contract = protox::compile(["worker.proto"], ["../../proto"])?;
    // The generated `connect` for opening a channel would clash with our `Connect`.
    tonic_prost_build::configure()
        .build_transport(false)
        .compile_fds(contract)?;
    Ok(())
}
