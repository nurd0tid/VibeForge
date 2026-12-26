use std::io::{self, Read, Write};
use vibeforge_visual_core::{failure_json, handle_request, CoreError};

fn main() -> io::Result<()> {
    let mut input = Vec::new();
    let result = io::stdin().lock().read_to_end(&mut input);
    let response = match result {
        Ok(_) => handle_request(&input),
        Err(_) => failure_json(&CoreError::new(
            "readFailed",
            "The visual engine could not read the request.",
        )),
    };
    let mut stdout = io::stdout().lock();
    stdout.write_all(&response)?;
    stdout.write_all(b"\n")
}
