#![forbid(unsafe_code)]

use agents_dir_core::{parse_markdown_document, MetadataValue};
use std::collections::BTreeMap;
use std::io::{self, BufRead, Write};

const PROTOCOL: &str = "v1";
const BASE64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn main() {
    let stdin = io::stdin();
    let mut stdout = io::BufWriter::new(io::stdout().lock());

    for line in stdin.lock().lines() {
        let response = match line {
            Ok(line) => handle_request(&line),
            Err(_) => error_response("invalid UTF-8 request"),
        };
        let _ = writeln!(stdout, "{response}");
        let _ = stdout.flush();
    }
}

fn handle_request(line: &str) -> String {
    let mut fields = line.split('\t');
    if fields.next() != Some(PROTOCOL) || fields.next() != Some("parse") {
        return error_response("unsupported request");
    }

    let Some(source) = fields.next().and_then(decode_base64) else {
        return error_response("invalid source encoding");
    };
    let Some(content) = fields.next().and_then(decode_base64) else {
        return error_response("invalid content encoding");
    };
    if fields.next().is_some() {
        return error_response("unexpected request fields");
    }

    let source = match String::from_utf8(source) {
        Ok(source) => source,
        Err(_) => return error_response("source is not UTF-8"),
    };
    let content = match String::from_utf8(content) {
        Ok(content) => content,
        Err(_) => return error_response("content is not UTF-8"),
    };

    let Some(document) = parse_markdown_document(&content, source) else {
        return format!("{PROTOCOL}\tnone");
    };

    format!(
        "{PROTOCOL}\tok\t{}\t{}\t{}",
        encode_base64(document.source.to_string_lossy().as_bytes()),
        encode_base64(document.body.as_bytes()),
        encode_base64(metadata_json(&document.metadata).as_bytes()),
    )
}

fn error_response(message: &str) -> String {
    format!("{PROTOCOL}\terror\t{}", encode_base64(message.as_bytes()))
}

fn metadata_json(metadata: &BTreeMap<String, MetadataValue>) -> String {
    let mut output = String::from("{");
    for (index, (key, value)) in metadata.iter().enumerate() {
        if index > 0 {
            output.push(',');
        }
        output.push_str(&json_string(key));
        output.push(':');
        output.push_str(&value_json(value));
    }
    output.push('}');
    output
}

fn value_json(value: &MetadataValue) -> String {
    match value {
        MetadataValue::String(value) => json_string(value),
        MetadataValue::Number(value) if value.is_finite() => value.to_string(),
        MetadataValue::Number(_) => "null".to_owned(),
        MetadataValue::Boolean(value) => value.to_string(),
        MetadataValue::Null => "null".to_owned(),
        MetadataValue::Array(values) => {
            let mut output = String::from("[");
            for (index, value) in values.iter().enumerate() {
                if index > 0 {
                    output.push(',');
                }
                output.push_str(&value_json(value));
            }
            output.push(']');
            output
        }
        MetadataValue::Object(values) => {
            let mut output = String::from("{");
            for (index, (key, value)) in values.iter().enumerate() {
                if index > 0 {
                    output.push(',');
                }
                output.push_str(&json_string(key));
                output.push(':');
                output.push_str(&value_json(value));
            }
            output.push('}');
            output
        }
    }
}

fn json_string(value: &str) -> String {
    let mut output = String::from("\"");
    for character in value.chars() {
        match character {
            '"' => output.push_str("\\\""),
            '\\' => output.push_str("\\\\"),
            '\n' => output.push_str("\\n"),
            '\r' => output.push_str("\\r"),
            '\t' => output.push_str("\\t"),
            character if character.is_control() => {
                output.push_str(&format!("\\u{:04x}", character as u32));
            }
            character => output.push(character),
        }
    }
    output.push('"');
    output
}

fn encode_base64(bytes: &[u8]) -> String {
    let mut output = String::new();
    for chunk in bytes.chunks(3) {
        let first = chunk[0];
        output.push(BASE64[(first >> 2) as usize] as char);
        output.push(
            BASE64[((first & 0b11) << 4 | chunk.get(1).copied().unwrap_or(0) >> 4) as usize]
                as char,
        );
        if let Some(second) = chunk.get(1) {
            output.push(
                BASE64[((second & 0b1111) << 2 | chunk.get(2).copied().unwrap_or(0) >> 6) as usize]
                    as char,
            );
        } else {
            output.push('=');
        }
        if let Some(third) = chunk.get(2) {
            output.push(BASE64[(third & 0b111111) as usize] as char);
        } else {
            output.push('=');
        }
    }
    output
}

fn decode_base64(value: &str) -> Option<Vec<u8>> {
    if !value.len().is_multiple_of(4) {
        return None;
    }

    let mut output = Vec::new();
    for (chunk_index, chunk) in value.as_bytes().chunks(4).enumerate() {
        let last = chunk_index + 1 == value.len() / 4;
        let first = base64_value(chunk[0])?;
        let second = base64_value(chunk[1])?;
        let third = if chunk[2] == b'=' {
            if chunk[3] != b'=' || !last {
                return None;
            }
            None
        } else {
            Some(base64_value(chunk[2])?)
        };
        let fourth = if chunk[3] == b'=' {
            if !last {
                return None;
            }
            None
        } else {
            Some(base64_value(chunk[3])?)
        };

        output.push(first << 2 | second >> 4);
        if let Some(third) = third {
            output.push(second << 4 | third >> 2);
            if let Some(fourth) = fourth {
                output.push(third << 6 | fourth);
            }
        }
    }
    Some(output)
}

fn base64_value(value: u8) -> Option<u8> {
    BASE64
        .iter()
        .position(|item| *item == value)
        .map(|value| value as u8)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_base64() {
        for value in ["", "a", "ab", "abc", "frontmatter: ✓"] {
            assert_eq!(
                String::from_utf8(decode_base64(&encode_base64(value.as_bytes())).unwrap())
                    .unwrap(),
                value
            );
        }
    }

    #[test]
    fn emits_parse_response() {
        let response = handle_request(&format!(
            "{PROTOCOL}\tparse\t{}\t{}",
            encode_base64(b"reviewer.md"),
            encode_base64(b"---\nname: reviewer\n---\nReview")
        ));
        let fields = response.split('\t').collect::<Vec<_>>();
        assert_eq!(fields[0..2], [PROTOCOL, "ok"]);
        assert_eq!(
            String::from_utf8(decode_base64(fields[2]).unwrap()).unwrap(),
            "reviewer.md"
        );
        assert_eq!(
            String::from_utf8(decode_base64(fields[3]).unwrap()).unwrap(),
            "Review"
        );
        assert_eq!(
            String::from_utf8(decode_base64(fields[4]).unwrap()).unwrap(),
            r#"{"name":"reviewer"}"#
        );
    }

    #[test]
    fn emits_none_for_plain_markdown() {
        let response = handle_request(&format!(
            "{PROTOCOL}\tparse\t{}\t{}",
            encode_base64(b"reviewer.md"),
            encode_base64(b"Review")
        ));
        assert_eq!(response, format!("{PROTOCOL}\tnone"));
    }
}
