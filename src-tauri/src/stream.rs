//! What a model answers, put together from the pieces that arrive while it writes.
//!
//! Anthropic and the OpenAI-shaped APIs send different pieces. Both end up in an `Answer`, and in
//! the same events for the interface: `text`, `thinking`, `note`, `call` (a tool it starts to
//! use) and `input` (what it is writing for that tool).

use serde_json::{json, Map, Value};

#[derive(Default, Debug)]
pub struct Answer {
    pub text: String,
    /// What it says it is doing between tools, when that comes apart from the text.
    pub notes: Vec<String>,
    pub calls: Vec<Value>,
    pub truncated: bool,
    pub refused: bool,
    /// The provider's own form of this answer: some models need to get it back untouched.
    pub raw: Value,
    pub usage: Value,
}

pub type Emit<'a> = &'a (dyn Fn(Value) + Send + Sync);

fn append(value: &mut Value, more: &str) {
    match value {
        Value::String(text) => text.push_str(more),
        other => *other = json!(more),
    }
}

/// The input of a tool as an object. The model may have written something else.
fn call(id: &str, name: &str, input: &str) -> Value {
    match serde_json::from_str::<Map<String, Value>>(if input.trim().is_empty() { "{}" } else { input }) {
        Ok(input) => json!({ "id": id, "name": name, "input": input }),
        Err(_) => json!({ "id": id, "name": name, "input": {}, "invalid": input }),
    }
}

/// Splits server-sent events. Pieces can end anywhere, even inside a letter.
#[derive(Default)]
pub struct Events(Vec<u8>);

impl Events {
    pub fn add(&mut self, piece: &[u8]) -> Vec<Value> {
        self.0.extend_from_slice(piece);
        let Some(end) = self.0.iter().rposition(|b| *b == b'\n') else { return Vec::new() };
        let ready: Vec<u8> = self.0.drain(..=end).collect();
        String::from_utf8_lossy(&ready).lines().filter_map(|line| serde_json::from_str(line.strip_prefix("data:")?.trim()).ok()).collect()
    }
}

#[derive(Default)]
pub struct Claude {
    blocks: Vec<Value>,
    inputs: Vec<String>,
    stop: String,
    usage: Map<String, Value>,
}

impl Claude {
    pub fn event(&mut self, event: &Value, emit: Emit) {
        let index = event["index"].as_u64().unwrap_or(0) as usize;
        match event["type"].as_str().unwrap_or_default() {
            "message_start" => self.count(&event["message"]["usage"]),
            "content_block_start" => {
                self.blocks.resize(index + 1, Value::Null);
                self.inputs.resize(index + 1, String::new());
                let block = &event["content_block"];
                match block["type"].as_str() {
                    Some("tool_use") => emit(json!({ "type": "call", "name": block["name"] })),
                    Some("thinking" | "redacted_thinking") => emit(json!({ "type": "thinking" })),
                    _ => {}
                }
                self.blocks[index] = block.clone();
            }
            "content_block_delta" if index < self.blocks.len() => {
                let (block, delta) = (&mut self.blocks[index], &event["delta"]);
                let piece = |name: &str| delta[name].as_str().unwrap_or_default();
                match delta["type"].as_str().unwrap_or_default() {
                    "text_delta" => {
                        append(&mut block["text"], piece("text"));
                        emit(json!({ "type": "text", "text": piece("text") }));
                    }
                    "thinking_delta" => {
                        append(&mut block["thinking"], piece("thinking"));
                        emit(json!({ "type": "note", "text": piece("thinking") }));
                    }
                    "signature_delta" => append(&mut block["signature"], piece("signature")),
                    "input_json_delta" => {
                        self.inputs[index].push_str(piece("partial_json"));
                        emit(json!({ "type": "input", "text": piece("partial_json") }));
                    }
                    _ => {}
                }
            }
            "message_delta" => {
                self.stop = event["delta"]["stop_reason"].as_str().unwrap_or_default().into();
                self.count(&event["usage"]);
            }
            _ => {}
        }
    }

    fn count(&mut self, usage: &Value) {
        for (name, value) in usage.as_object().into_iter().flatten().filter(|(_, value)| value.is_u64()) {
            self.usage.insert(name.clone(), value.clone());
        }
    }

    /// An answer that came whole.
    pub fn whole(data: &Value) -> Self {
        let blocks = data["content"].as_array().cloned().unwrap_or_default();
        let mut claude = Self { inputs: vec![String::new(); blocks.len()], blocks, stop: data["stop_reason"].as_str().unwrap_or_default().into(), usage: Map::new() };
        claude.count(&data["usage"]);
        claude
    }

    pub fn finish(mut self) -> Answer {
        let mut answer = Answer { truncated: self.stop == "max_tokens", refused: self.stop == "refusal", ..Default::default() };
        for (block, input) in self.blocks.iter_mut().zip(&self.inputs) {
            match block["type"].as_str() {
                Some("text") => answer.text.push_str(block["text"].as_str().unwrap_or_default()),
                Some("thinking") => answer.notes.extend(block["thinking"].as_str().filter(|t| !t.trim().is_empty()).map(str::to_string)),
                Some("tool_use") => {
                    let whole = block["input"].to_string();
                    let made = call(block["id"].as_str().unwrap_or_default(), block["name"].as_str().unwrap_or_default(), if input.is_empty() { &whole } else { input });
                    block["input"] = made["input"].clone();
                    answer.calls.push(made);
                }
                _ => {}
            }
        }
        let n = |name: &str| self.usage.get(name).and_then(Value::as_u64).unwrap_or(0);
        answer.usage = json!({ "input": n("input_tokens"), "output": n("output_tokens"), "cacheRead": n("cache_read_input_tokens"), "cacheWrite": n("cache_creation_input_tokens") });
        self.blocks.retain(|block| !block.is_null());
        answer.raw = json!(self.blocks);
        answer
    }
}

#[derive(Default)]
struct OpenCall {
    id: String,
    name: String,
    arguments: String,
    /// Gemini signs its calls here, and wants the signature back.
    extra: Value,
}

#[derive(Default)]
pub struct OpenAi {
    text: String,
    calls: Vec<OpenCall>,
    /// Reasoning that the provider asks to get back, under the name it gave it.
    reasoning: Map<String, Value>,
    finish: String,
    usage: Value,
}

impl OpenAi {
    pub fn event(&mut self, event: &Value, emit: Emit) {
        if event["usage"].is_object() {
            self.usage = event["usage"].clone();
        }
        let choice = &event["choices"][0];
        self.take(if choice["delta"].is_object() { &choice["delta"] } else { &choice["message"] }, emit);
        if let Some(reason) = choice["finish_reason"].as_str() {
            self.finish = reason.into();
        }
    }

    fn take(&mut self, delta: &Value, emit: Emit) {
        // Mistral's reasoning models answer with a list of parts instead of a string.
        let parts = delta["content"].as_array().map(Vec::as_slice).unwrap_or_default();
        let text: String = match delta["content"].as_str() {
            Some(text) => text.into(),
            None => parts.iter().filter(|p| p["type"] == "text").filter_map(|p| p["text"].as_str()).collect(),
        };
        if !text.is_empty() {
            self.text.push_str(&text);
            emit(json!({ "type": "text", "text": text }));
        }
        let mut thinking = parts.iter().any(|p| p["type"] == "thinking");
        for name in ["reasoning_content", "reasoning"] {
            if let Some(more) = delta[name].as_str().filter(|t| !t.is_empty()) {
                append(self.reasoning.entry(name).or_insert(Value::Null), more);
                thinking = true;
            }
        }
        if let Some(more) = delta["reasoning_details"].as_array() {
            if let Some(all) = self.reasoning.entry("reasoning_details").or_insert_with(|| json!([])).as_array_mut() {
                all.extend(more.iter().cloned());
            }
            thinking = true;
        }
        if thinking {
            emit(json!({ "type": "thinking" }));
        }
        for (n, piece) in delta["tool_calls"].as_array().into_iter().flatten().enumerate() {
            let id = piece["id"].as_str().unwrap_or_default();
            let function = &piece["function"];
            let mut at = piece["index"].as_u64().map_or(n, |i| i as usize);
            // Gemini gives every call the index 0, each with its own id.
            if self.calls.get(at).is_some_and(|c| !id.is_empty() && !c.id.is_empty() && c.id != id) {
                at = self.calls.iter().position(|c| c.id == id).unwrap_or(self.calls.len());
            }
            if at >= self.calls.len() {
                self.calls.resize_with(at + 1, OpenCall::default);
            }
            let open = &mut self.calls[at];
            if !id.is_empty() {
                open.id = id.into();
            }
            if let Some(name) = function["name"].as_str().filter(|name| !name.is_empty() && open.name.is_empty()) {
                open.name = name.into();
                emit(json!({ "type": "call", "name": name }));
            }
            if piece["extra_content"].is_object() {
                open.extra = piece["extra_content"].clone();
            }
            // Some local servers send the object itself.
            let arguments = if function["arguments"].is_object() { function["arguments"].to_string() } else { function["arguments"].as_str().unwrap_or_default().into() };
            if !arguments.is_empty() {
                open.arguments.push_str(&arguments);
                emit(json!({ "type": "input", "text": arguments }));
            }
        }
    }

    pub fn finish(mut self) -> Answer {
        self.calls.retain(|c| !c.name.is_empty());
        for (n, open) in self.calls.iter_mut().enumerate().filter(|(_, c)| c.id.is_empty()) {
            open.id = format!("call{n:05}");
        }
        let calls: Vec<Value> = self.calls.iter().map(|c| call(&c.id, &c.name, &c.arguments)).collect();
        let mut raw = Map::new();
        raw.insert("role".into(), json!("assistant"));
        raw.insert("content".into(), if self.text.is_empty() && !calls.is_empty() { Value::Null } else { json!(self.text) });
        if !calls.is_empty() {
            let sent = self.calls.iter().zip(&calls).map(|(open, made)| {
                let mut sent = json!({ "id": open.id, "type": "function", "function": { "name": open.name, "arguments": made["input"].to_string() } });
                if open.extra.is_object() {
                    sent["extra_content"] = open.extra.clone();
                }
                sent
            });
            raw.insert("tool_calls".into(), sent.collect());
        }
        raw.extend(self.reasoning);

        let usage = &self.usage;
        let n = |value: &Value| value.as_u64().unwrap_or(0);
        let cached = n(&usage["prompt_tokens_details"]["cached_tokens"]).max(n(&usage["prompt_cache_hit_tokens"]));
        let mut counted = json!({ "input": n(&usage["prompt_tokens"]).saturating_sub(cached), "output": n(&usage["completion_tokens"]), "cacheRead": cached, "cacheWrite": 0 });
        // OpenRouter says what it charged.
        if usage["cost"].is_number() {
            counted["cost"] = usage["cost"].clone();
        }
        Answer {
            refused: self.text.is_empty() && calls.is_empty() && self.finish == "content_filter",
            truncated: self.finish == "length",
            text: self.text,
            notes: Vec::new(),
            calls,
            raw: raw.into(),
            usage: counted,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn events_can_be_cut_anywhere() {
        let mut events = Events::default();
        let bytes = "event: x\ndata: {\"a\":\"ñ\"}\r\n\ndata: [DONE]\n".as_bytes();
        let found: Vec<Value> = bytes.iter().flat_map(|b| events.add(&[*b])).collect();
        assert_eq!(found, [json!({ "a": "ñ" })]);
    }

    #[test]
    fn claude_blocks_are_kept_as_they_came() {
        let mut claude = Claude::default();
        for event in [
            json!({ "type": "message_start", "message": { "usage": { "input_tokens": 7, "cache_read_input_tokens": 90, "output_tokens": 1 } } }),
            json!({ "type": "content_block_start", "index": 0, "content_block": { "type": "thinking", "thinking": "", "signature": "" } }),
            json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "signature_delta", "signature": "abc" } }),
            json!({ "type": "content_block_start", "index": 1, "content_block": { "type": "tool_use", "id": "t1", "name": "read_file", "input": {} } }),
            json!({ "type": "content_block_delta", "index": 1, "delta": { "type": "input_json_delta", "partial_json": "{\"path\":" } }),
            json!({ "type": "content_block_delta", "index": 1, "delta": { "type": "input_json_delta", "partial_json": "\"a.ts\"}" } }),
            json!({ "type": "message_delta", "delta": { "stop_reason": "tool_use" }, "usage": { "output_tokens": 20 } }),
        ] {
            claude.event(&event, &|_| {});
        }
        let answer = claude.finish();
        assert_eq!(answer.calls, [json!({ "id": "t1", "name": "read_file", "input": { "path": "a.ts" } })]);
        assert_eq!(answer.raw[0], json!({ "type": "thinking", "thinking": "", "signature": "abc" }));
        assert_eq!(answer.raw[1]["input"], json!({ "path": "a.ts" }));
        assert_eq!(answer.usage, json!({ "input": 7, "output": 20, "cacheRead": 90, "cacheWrite": 0 }));
    }

    #[test]
    fn openai_calls_are_put_together() {
        let mut open = OpenAi::default();
        let delta = |calls: Value| json!({ "choices": [{ "delta": { "tool_calls": calls } }] });
        open.event(&delta(json!([{ "index": 0, "id": "a", "function": { "name": "run", "arguments": "{\"x\"" } }])), &|_| {});
        open.event(&delta(json!([{ "index": 0, "function": { "arguments": ":1}" } }])), &|_| {});
        // Another one with the same index, and one that isn't valid.
        open.event(&delta(json!([{ "index": 0, "id": "b", "function": { "name": "read", "arguments": "{\"y" }, "extra_content": { "google": 1 } }])), &|_| {});
        let answer = open.finish();
        assert_eq!(answer.calls[0], json!({ "id": "a", "name": "run", "input": { "x": 1 } }));
        assert_eq!(answer.calls[1]["invalid"], "{\"y");
        assert_eq!(answer.raw["tool_calls"][1]["extra_content"], json!({ "google": 1 }));
        assert_eq!(answer.raw["tool_calls"][1]["function"]["arguments"], "{}");
    }
}
