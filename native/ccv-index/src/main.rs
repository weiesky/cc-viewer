// Protocol 1: stdin is a read-only epoch handle. Return only the byte
// position of the last snapshot before the first row beyond the window.
// A nonzero exit requests a full JS scan. Never echo user data.
use serde::Deserialize;
use std::io::{self, BufRead, Read};
use std::process::ExitCode;

const LINE_LIMIT: u64 = 8 * 1024 * 1024;
const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;

#[derive(Deserialize)]
struct Event {
    seq: u64,
    t: String,
}

fn locate(mut reader: impl BufRead, minimum: u64, line_limit: u64) -> Option<u64> {
    let mut start = 0;
    let mut offset = 0u64;
    let mut buf = Vec::new();
    loop {
        buf.clear();
        let len = reader.by_ref().take(line_limit + 1).read_until(b'\n', &mut buf).ok()? as u64;
        if len == 0 {
            break;
        }
        if len > line_limit || buf.last() != Some(&b'\n') {
            return None;
        }
        let line = std::str::from_utf8(&buf).ok()?.trim_ascii();
        if !line.is_empty() {
            let event: Event = serde_json::from_str(line).ok()?;
            if event.seq > MAX_SAFE_INTEGER {
                return None;
            }
            if event.seq > minimum {
                break;
            }
            if event.t == "snapshot" {
                start = offset;
            }
        }
        offset = offset.checked_add(len)?;
    }
    Some(start)
}

fn main() -> ExitCode {
    let Some(minimum) = std::env::args().nth(1).and_then(|s| s.parse::<u64>().ok()) else {
        return ExitCode::FAILURE;
    };
    match locate(io::stdin().lock(), minimum, LINE_LIMIT) {
        Some(offset) => {
            println!("CCV1 {offset}");
            ExitCode::SUCCESS
        }
        None => ExitCode::FAILURE,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offsets_and_physical_order() {
        let prefix = "{\"seq\":1,\"t\":\"snapshot\",\"msgs\":[\"中\"]}\r\n\n";
        let text = format!("{prefix}{{\"t\":\"snapshot\",\"seq\":2}}\n{{\"seq\":4,\"t\":\"append\"}}\n{{\"seq\":3,\"t\":\"snapshot\"}}\n");
        assert_eq!(locate(text.as_bytes(), 1, 512), Some(0));
        assert_eq!(locate(text.as_bytes(), 3, 512), Some(prefix.len() as u64));
    }

    #[test]
    fn uncertain_inputs_fall_back() {
        for line in ["{", "{\"seq\":1,\"t\":\"append\"}", "{\"seq\":1,\"seq\":2,\"t\":\"snapshot\"}\n",
                     "{\"seq\":9007199254740992,\"t\":\"snapshot\"}\n", "{\"t\":\"append\"}\n"] {
            assert!(locate(line.as_bytes(), 4, 512).is_none());
        }
        assert!(locate(b"{\"seq\":1,\"t\":\"snapshot\"}\n".as_slice(), 2, 8).is_none());
    }
}
