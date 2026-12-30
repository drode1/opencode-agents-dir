#![forbid(unsafe_code)]

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq)]
pub enum MetadataValue {
    String(String),
    Number(f64),
    Boolean(bool),
    Null,
    Array(Vec<Self>),
}

#[derive(Debug, Clone, PartialEq)]
pub struct MarkdownDocument {
    pub source: PathBuf,
    pub metadata: BTreeMap<String, MetadataValue>,
    pub body: String,
}

impl MetadataValue {
    pub fn as_str(&self) -> Option<&str> {
        match self {
            Self::String(value) if !value.trim().is_empty() => Some(value.trim()),
            _ => None,
        }
    }

    pub fn as_string_array(&self) -> Vec<&str> {
        match self {
            Self::Array(values) => values.iter().filter_map(Self::as_str).collect(),
            _ => Vec::new(),
        }
    }
}

pub fn source_roots(
    project_directory: impl AsRef<Path>,
    home_directory: impl AsRef<Path>,
    xdg_config_home: Option<&Path>,
    include_global: bool,
) -> Vec<PathBuf> {
    let home = home_directory.as_ref();
    let config = xdg_config_home
        .map(Path::to_path_buf)
        .unwrap_or_else(|| home.join(".config"));
    let mut roots = Vec::new();

    if include_global {
        push_unique(&mut roots, home.join(".agents"));
        push_unique(&mut roots, config.join(".agents"));
    }
    push_unique(&mut roots, project_directory.as_ref().join(".agents"));
    roots
}

pub fn parse_markdown_document(
    content: &str,
    source: impl Into<PathBuf>,
) -> Option<MarkdownDocument> {
    let mut lines = content.split_inclusive('\n').collect::<Vec<_>>();
    if lines
        .first()
        .is_none_or(|line| line.trim_end_matches(&['\r', '\n'][..]) != "---")
    {
        return None;
    }
    lines.remove(0);

    let closing = lines.iter().position(|line| {
        matches!(
            line.trim_end_matches(&['\r', '\n'][..]).trim(),
            "---" | "..."
        )
    })?;
    let header = lines[..closing]
        .iter()
        .map(|line| line.trim_end_matches(&['\r', '\n'][..]))
        .collect::<Vec<_>>();
    let body = lines[closing + 1..]
        .iter()
        .copied()
        .collect::<String>()
        .trim()
        .to_owned();

    Some(MarkdownDocument {
        source: source.into(),
        metadata: parse_header(&header),
        body,
    })
}

fn push_unique(values: &mut Vec<PathBuf>, value: PathBuf) {
    if !values.iter().any(|existing| existing == &value) {
        values.push(value);
    }
}

fn parse_header(lines: &[&str]) -> BTreeMap<String, MetadataValue> {
    let mut result = BTreeMap::new();
    let mut current_key: Option<&str> = None;
    let mut index = 0;

    while index < lines.len() {
        let raw = lines[index];
        let trimmed = raw.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            index += 1;
            continue;
        }

        if let Some(item) = trimmed.strip_prefix("- ") {
            if let Some(key) = current_key {
                match result.get_mut(key) {
                    Some(MetadataValue::Array(values)) => values.push(scalar(item)),
                    _ => {
                        result.insert(key.to_owned(), MetadataValue::Array(vec![scalar(item)]));
                    }
                }
            }
            index += 1;
            continue;
        }

        if let Some((key, value)) = field(raw) {
            current_key = Some(key);
            let value = strip_comment(value);
            if is_block_scalar(&value) {
                let (block, next) = take_block(lines, index + 1);
                result.insert(
                    key.to_owned(),
                    MetadataValue::String(block_scalar(&value, &block)),
                );
                index = next;
                continue;
            }
            result.insert(
                key.to_owned(),
                if value.is_empty() {
                    MetadataValue::Array(Vec::new())
                } else {
                    scalar(&value)
                },
            );
            index += 1;
            continue;
        }

        if let Some((key, value)) = nested_field(raw)
            && current_key == Some("metadata")
            && key == "opencode/autoinvoke"
        {
            result.insert(key.to_owned(), scalar(value));
        }
        index += 1;
    }

    result
}

fn field(line: &str) -> Option<(&str, &str)> {
    if line.chars().next().is_some_and(char::is_whitespace) {
        return None;
    }
    let (key, value) = line.split_once(':')?;
    if key.is_empty()
        || !key
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-')
    {
        return None;
    }
    Some((key, value.trim()))
}

fn nested_field(line: &str) -> Option<(&str, &str)> {
    let trimmed = line.trim();
    let (key, value) = trimmed.split_once(':')?;
    Some((key.trim_matches(['\'', '"']), value.trim()))
}

fn is_indented(line: &str) -> bool {
    line.chars().next().is_some_and(char::is_whitespace)
}

fn is_block_scalar(value: &str) -> bool {
    matches!(value, ">" | ">-" | ">+" | "|" | "|-" | "|+")
}

fn take_block<'a>(lines: &'a [&'a str], start: usize) -> (Vec<&'a str>, usize) {
    let mut block = Vec::new();
    let mut index = start;
    while index < lines.len() {
        if lines[index].trim().is_empty() || is_indented(lines[index]) {
            block.push(lines[index]);
            index += 1;
        } else {
            break;
        }
    }
    (block, index)
}

fn block_scalar(style: &str, lines: &[&str]) -> String {
    let indent = lines
        .iter()
        .filter(|line| !line.trim().is_empty())
        .filter_map(|line| line.find(|ch: char| !ch.is_whitespace()))
        .min()
        .unwrap_or(0);
    let content = lines
        .iter()
        .map(|line| line.get(indent..).unwrap_or("").trim_end())
        .collect::<Vec<_>>()
        .join("\n")
        .trim_end_matches('\n')
        .to_owned();
    let text = if style.starts_with('>') {
        fold_block(&content)
    } else {
        content
    };
    if style.ends_with('-') || text.is_empty() {
        text
    } else {
        format!("{text}\n")
    }
}

fn fold_block(content: &str) -> String {
    let lines = content.lines().collect::<Vec<_>>();
    let mut output = String::new();
    for (index, line) in lines.iter().enumerate() {
        output.push_str(line);
        let Some(next) = lines.get(index + 1) else {
            continue;
        };
        if line.is_empty() {
            if next.is_empty() {
                output.push('\n');
            }
        } else if next.is_empty() {
            output.push('\n');
        } else {
            output.push(' ');
        }
    }
    output
}

fn scalar(value: &str) -> MetadataValue {
    let trimmed = strip_comment(value);
    if trimmed.is_empty() {
        return MetadataValue::String(String::new());
    }
    if trimmed == "null" || trimmed == "~" {
        return MetadataValue::Null;
    }
    if trimmed == "true" {
        return MetadataValue::Boolean(true);
    }
    if trimmed == "false" {
        return MetadataValue::Boolean(false);
    }
    if let Ok(number) = trimmed.parse::<f64>() {
        return MetadataValue::Number(number);
    }
    if trimmed.starts_with('"') && trimmed.ends_with('"') && trimmed.len() >= 2 {
        return MetadataValue::String(unescape_double_quoted(&trimmed[1..trimmed.len() - 1]));
    }
    if trimmed.starts_with('\'') && trimmed.ends_with('\'') && trimmed.len() >= 2 {
        return MetadataValue::String(trimmed[1..trimmed.len() - 1].replace("''", "'"));
    }
    if trimmed.starts_with('[') && trimmed.ends_with(']') && trimmed.len() >= 2 {
        return MetadataValue::Array(
            split_inline(&trimmed[1..trimmed.len() - 1])
                .into_iter()
                .filter(|item| !item.is_empty())
                .map(|item| scalar(&item))
                .collect(),
        );
    }
    MetadataValue::String(trimmed.to_owned())
}

fn strip_comment(value: &str) -> String {
    let chars = value.chars().collect::<Vec<_>>();
    let mut quote = None;
    for index in 0..chars.len() {
        let ch = chars[index];
        if (ch == '"' || ch == '\'') && (index == 0 || chars[index - 1] != '\\') {
            if quote.is_none() {
                quote = Some(ch);
            } else if quote == Some(ch) {
                quote = None;
            }
        }
        if ch == '#' && quote.is_none() && index > 0 && chars[index - 1].is_whitespace() {
            return chars[..index].iter().collect::<String>().trim().to_owned();
        }
    }
    value.trim().to_owned()
}

fn split_inline(value: &str) -> Vec<String> {
    let chars = value.chars().collect::<Vec<_>>();
    let mut result = Vec::new();
    let mut start = 0;
    let mut quote = None;
    let mut depth = 0i32;
    for (index, ch) in chars.iter().copied().enumerate() {
        if (ch == '"' || ch == '\'') && (index == 0 || chars[index - 1] != '\\') {
            if quote.is_none() {
                quote = Some(ch);
            } else if quote == Some(ch) {
                quote = None;
            }
        } else if quote.is_none() && matches!(ch, '[' | '{') {
            depth += 1;
        } else if quote.is_none() && matches!(ch, ']' | '}') {
            depth -= 1;
        } else if quote.is_none() && ch == ',' && depth == 0 {
            result.push(
                chars[start..index]
                    .iter()
                    .collect::<String>()
                    .trim()
                    .to_owned(),
            );
            start = index + 1;
        }
    }
    result.push(chars[start..].iter().collect::<String>().trim().to_owned());
    result
}

fn unescape_double_quoted(value: &str) -> String {
    let mut output = String::new();
    let mut escaped = false;
    for ch in value.chars() {
        if escaped {
            output.push(match ch {
                'n' => '\n',
                'r' => '\r',
                't' => '\t',
                other => other,
            });
            escaped = false;
        } else if ch == '\\' {
            escaped = true;
        } else {
            output.push(ch);
        }
    }
    if escaped {
        output.push('\\');
    }
    output
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_frontmatter_and_body() {
        let document = parse_markdown_document(
            "---\nname: reviewer\ndescription: \"Review: carefully\"\nmodel: '@review'\ntools:\n  - read\n  - task\nspawns:\n  - child-agent\n---\n# Review\n\nInspect the patch.\n",
            "/project/.agents/agents/reviewer.md",
        )
        .expect("frontmatter");

        assert_eq!(
            document.metadata["name"],
            MetadataValue::String("reviewer".into())
        );
        assert_eq!(
            document.metadata["description"],
            MetadataValue::String("Review: carefully".into())
        );
        assert_eq!(
            document.metadata["tools"].as_string_array(),
            vec!["read", "task"]
        );
        assert_eq!(document.body, "# Review\n\nInspect the patch.");
    }

    #[test]
    fn parses_block_scalars() {
        let folded = parse_markdown_document(
            "---\ndescription: >\n  First line\n  second: line\n\n  Next\nname: demo\n---\n",
            "",
        )
        .expect("frontmatter");
        assert_eq!(
            folded.metadata["description"],
            MetadataValue::String("First line second: line\nNext\n".into())
        );

        let literal = parse_markdown_document(
            "---\ndescription: |-\n  First line\n  second: line\n\n  Next\n---\n",
            "",
        )
        .expect("frontmatter");
        assert_eq!(
            literal.metadata["description"],
            MetadataValue::String("First line\nsecond: line\n\nNext".into())
        );
    }

    #[test]
    fn preserves_source_precedence_order() {
        let roots = source_roots(
            "/project",
            "/home/operator",
            Some(Path::new("/home/operator/.config")),
            true,
        );
        assert_eq!(
            roots,
            vec![
                PathBuf::from("/home/operator/.agents"),
                PathBuf::from("/home/operator/.config/.agents"),
                PathBuf::from("/project/.agents"),
            ]
        );
    }

    #[test]
    fn rejects_documents_without_frontmatter() {
        assert_eq!(parse_markdown_document("Review", "review.md"), None);
    }
}
