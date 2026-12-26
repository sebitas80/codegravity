//! Calls to the AI providers.
//!
//! Errors the interface translates use the form `t:<key>[:<detail>]`.

use crate::catalog::{self, ModelOption};
use crate::stream::{Answer, Claude, Emit, Events, OpenAi};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::{ipc::Channel, State};
use tokio::sync::Notify;

/// How long to wait for an answer to begin: current models think first, and a local one may have to load.
const START_TIMEOUT: Duration = Duration::from_secs(240);
/// How long it may stay silent once it began.
const SILENCE_TIMEOUT: Duration = Duration::from_secs(120);
const MODELS_TIMEOUT: Duration = Duration::from_secs(15);
const ANTHROPIC_VERSION: &str = "2023-06-01";

/// Calls in progress, by the id the interface gave them, so `ai_abort` can cancel exactly one.
#[derive(Default)]
pub struct Chats(Mutex<HashMap<String, Arc<Notify>>>);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatRequest {
    provider: String,
    #[serde(default)]
    api_key: String,
    model: String,
    system: Option<String>,
    messages: Vec<Value>,
    request_id: Option<String>,
    /// What the model can use: name, description and the shape of its input.
    #[serde(default)]
    tools: Vec<Value>,
}

enum Failure {
    Message(String),
    Timeout,
    Network(reqwest::Error),
}

impl From<reqwest::Error> for Failure {
    fn from(err: reqwest::Error) -> Self {
        Self::Network(err)
    }
}

/// Created on first use: setting up TLS would otherwise slow down every start of the app.
pub fn client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder().user_agent(concat!("CodeGravity/", env!("CARGO_PKG_VERSION"))).build().unwrap_or_default()
    })
}

/// Pulls the message out of the error shapes providers use: {error:{message}}, {error:"…"}, {message}, {detail}, and Gemini's [{error}].
fn error_message(data: &Value) -> Option<String> {
    let body = if data.is_array() { &data[0] } else { data };
    [&body["error"], &body["error"]["message"], &body["message"], &body["detail"]].iter().find_map(|v| v.as_str()).map(str::to_string)
}

fn base_url(provider: &str, credential: &str) -> String {
    match provider {
        "gemini" => "https://generativelanguage.googleapis.com/v1beta/openai",
        "deepseek" => "https://api.deepseek.com",
        "qwen" => "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
        "kimi" => "https://api.moonshot.ai/v1",
        "nvidia" => "https://integrate.api.nvidia.com/v1",
        "groq" => "https://api.groq.com/openai/v1",
        "openrouter" => "https://openrouter.ai/api/v1",
        "mistral" => "https://api.mistral.ai/v1",
        // Cohere's native API isn't chat-completions-shaped; this is their OpenAI-compatibility endpoint.
        "cohere" => "https://api.cohere.ai/compatibility/v1",
        "xai" => "https://api.x.ai/v1",
        // Router aggregating many inference providers; its model list is already limited to chat models.
        "huggingface" => "https://router.huggingface.co/v1",
        "perplexity" => "https://api.perplexity.ai",
        "ollama" => return ollama_url(credential),
        _ => "https://api.openai.com/v1",
    }
    .to_string()
}

/// The stored Ollama credential is the local models folder (or a base URL in old configs); the
/// chat endpoint is always the local server.
fn ollama_url(credential: &str) -> String {
    let lower = credential.to_lowercase();
    let is_url = lower.starts_with("http://") || lower.starts_with("https://");
    let base = if is_url { credential.trim_end_matches('/') } else { "http://localhost:11434" };
    if base.ends_with("/v1") { base.to_string() } else { format!("{base}/v1") }
}

fn authorize(request: reqwest::RequestBuilder, provider: &str, key: &str) -> reqwest::RequestBuilder {
    match provider {
        "claude" => request.header("x-api-key", key).header("anthropic-version", ANTHROPIC_VERSION),
        "ollama" => request,
        // OpenRouter reads these to identify the calling app. Without them, requests share an
        // anonymous bucket with far more aggressive rate limits, especially on ":free" models.
        "openrouter" => request.bearer_auth(key).header("HTTP-Referer", "https://codegravity.app").header("X-Title", "CodeGravity"),
        _ => request.bearer_auth(key),
    }
}

/// Sends the request and reads its JSON answer. The flag says whether the status was a success.
async fn send(request: reqwest::RequestBuilder) -> Result<(u16, bool, Value), Failure> {
    let response = request.send().await?;
    let status = response.status();
    let body = response.bytes().await?;
    Ok((status.as_u16(), status.is_success(), serde_json::from_slice(&body).unwrap_or(Value::Null)))
}

/// Images as each API wants them. In ours they are `{ mime, data }`, with the data in base64.
fn claude_images(images: &Value) -> impl Iterator<Item = Value> + '_ {
    images.as_array().into_iter().flatten().map(|i| json!({ "type": "image", "source": { "type": "base64", "media_type": i["mime"], "data": i["data"] } }))
}

fn openai_images(images: &Value) -> impl Iterator<Item = Value> + '_ {
    let url = |i: &Value| format!("data:{};base64,{}", i["mime"].as_str().unwrap_or_default(), i["data"].as_str().unwrap_or_default());
    images.as_array().into_iter().flatten().map(move |i| json!({ "type": "image_url", "image_url": { "url": url(i) } }))
}

/// The conversation comes in one shape for every provider (`ChatMessage` in src/types): text,
/// `images`, the `calls` of a model to its tools, their `results`, and in `raw` the model's own
/// answer when it's the same one that gets it back.
fn claude_messages(messages: &[Value]) -> Vec<Value> {
    let convert = |m: &Value| {
        let text = m["content"].as_str().unwrap_or_default();
        if m["role"] == "assistant" {
            if m["raw"].is_array() {
                return json!({ "role": "assistant", "content": m["raw"] });
            }
            let calls = m["calls"].as_array().into_iter().flatten();
            let calls = calls.map(|c| json!({ "type": "tool_use", "id": c["id"], "name": c["name"], "input": c["input"] }));
            let blocks: Vec<Value> = (!text.trim().is_empty()).then(|| json!({ "type": "text", "text": text })).into_iter().chain(calls).collect();
            return json!({ "role": "assistant", "content": blocks });
        }
        let results = m["results"].as_array().into_iter().flatten().map(|r| {
            let content: Vec<Value> = std::iter::once(json!({ "type": "text", "text": r["content"] })).chain(claude_images(&r["images"])).collect();
            json!({ "type": "tool_result", "tool_use_id": r["id"], "content": content, "is_error": r["failed"] == true })
        });
        let mut blocks: Vec<Value> = results.chain(claude_images(&m["images"])).collect();
        if !text.trim().is_empty() {
            blocks.push(json!({ "type": "text", "text": text }));
        }
        json!({ "role": "user", "content": blocks })
    };
    messages.iter().map(convert).collect()
}

fn openai_messages(messages: &[Value], system: Option<&String>) -> Vec<Value> {
    let mut out: Vec<Value> = system.filter(|s| !s.is_empty()).map(|s| json!({ "role": "system", "content": s })).into_iter().collect();
    for m in messages {
        let text = m["content"].as_str().unwrap_or_default();
        if m["role"] == "assistant" {
            if m["raw"].is_object() {
                out.push(m["raw"].clone());
                continue;
            }
            let mut message = json!({ "role": "assistant", "content": text });
            if let Some(calls) = m["calls"].as_array().filter(|c| !c.is_empty()) {
                let calls = calls.iter().map(|c| json!({ "id": c["id"], "type": "function", "function": { "name": c["name"], "arguments": c["input"].to_string() } }));
                message["tool_calls"] = calls.collect();
            }
            out.push(message);
            continue;
        }
        let results = m["results"].as_array().map(Vec::as_slice).unwrap_or_default();
        out.extend(results.iter().map(|r| json!({ "role": "tool", "tool_call_id": r["id"], "content": r["content"] })));
        // The results of tools can't have images here: they go in a message of their own.
        let images: Vec<Value> = results.iter().flat_map(|r| openai_images(&r["images"])).chain(openai_images(&m["images"])).collect();
        if !images.is_empty() {
            let words = if text.is_empty() { "The images that the tools returned." } else { text };
            out.push(json!({ "role": "user", "content": std::iter::once(json!({ "type": "text", "text": words })).chain(images).collect::<Vec<_>>() }));
        } else if !text.is_empty() || results.is_empty() {
            out.push(json!({ "role": "user", "content": text }));
        }
    }
    out
}

/// What a request carries beyond the basics. Whatever a provider doesn't know is left out on a second try.
struct Extras {
    stream: bool,
    count: bool,
    updates: bool,
}

/// Models that keep what they say between tools apart, and only show it when asked.
fn writes_updates(model: &str) -> bool {
    let mut parts = model.trim_start_matches("claude-").split('-');
    let family = parts.next().unwrap_or_default();
    let mut number = || parts.next().and_then(|n| n.parse::<u32>().ok()).filter(|n| *n < 100).unwrap_or(0);
    let version = (number(), number());
    match family {
        "fable" | "mythos" => version >= (5, 0),
        "opus" | "sonnet" => version >= (5, 5),
        _ => false,
    }
}

fn chat_request(req: &ChatRequest, key: &str, with: &Extras) -> reqwest::RequestBuilder {
    if req.provider == "claude" {
        let mut body = json!({
            "model": req.model,
            // Thinking counts towards this limit too.
            "max_tokens": 32000,
            "stream": with.stream,
            "messages": claude_messages(&req.messages),
        });
        if let Some(system) = req.system.as_ref().filter(|s| !s.is_empty()) {
            body["system"] = json!(system);
        }
        if !req.tools.is_empty() {
            // Each step of a task sends the whole conversation again: what was already sent costs a fraction.
            body["cache_control"] = json!({ "type": "ephemeral" });
            let tool = |t: &Value| json!({ "name": t["name"], "description": t["description"], "input_schema": t["parameters"], "eager_input_streaming": with.stream });
            body["tools"] = req.tools.iter().map(tool).collect();
        }
        let mut request = client().post("https://api.anthropic.com/v1/messages");
        if with.updates {
            body["thinking"] = json!({ "type": "adaptive", "display": "updates" });
            request = request.header("anthropic-beta", "thinking-display-updates-2026-08-18");
        }
        return authorize(request, "claude", key).header("content-type", "application/json").body(body.to_string());
    }
    let mut body = json!({ "model": req.model, "messages": openai_messages(&req.messages, req.system.as_ref()), "stream": with.stream });
    if with.stream && with.count {
        body["stream_options"] = json!({ "include_usage": true });
    }
    if !req.tools.is_empty() {
        body["tools"] = req.tools.iter().map(|t| json!({ "type": "function", "function": t })).collect();
    }
    let request = client().post(format!("{}/chat/completions", base_url(&req.provider, key)));
    authorize(request, &req.provider, key).header("content-type", "application/json").body(body.to_string())
}

async fn in_time<T>(limit: Duration, wait: impl std::future::Future<Output = Result<T, reqwest::Error>>) -> Result<T, Failure> {
    tokio::time::timeout(limit, wait).await.map_err(|_| Failure::Timeout)?.map_err(Failure::Network)
}

async fn read_answer(mut response: reqwest::Response, claude: bool, emit: Emit<'_>) -> Result<Answer, Failure> {
    let kind = response.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
    let mut parts = (Claude::default(), OpenAi::default());
    if !kind.contains("event-stream") {
        let data: Value = serde_json::from_slice(&in_time(START_TIMEOUT, response.bytes()).await?).unwrap_or(Value::Null);
        // OpenRouter reports some upstream failures as HTTP 200 with an `error` and no choices.
        if data.is_null() || (!claude && data["choices"][0].is_null()) {
            return Err(Failure::Message(error_message(&data).unwrap_or_else(|| "API error".into())));
        }
        if claude {
            return Ok(Claude::whole(&data).finish());
        }
        parts.1.event(&data, emit);
        return Ok(parts.1.finish());
    }
    let mut events = Events::default();
    while let Some(piece) = in_time(SILENCE_TIMEOUT, response.chunk()).await? {
        for event in events.add(&piece) {
            if let Some(message) = error_message(&event).filter(|_| !event["error"].is_null()) {
                return Err(Failure::Message(message));
            }
            if claude { parts.0.event(&event, emit) } else { parts.1.event(&event, emit) }
        }
    }
    Ok(if claude { parts.0.finish() } else { parts.1.finish() })
}

async fn chat(req: &ChatRequest, key: &str, emit: Emit<'_>) -> Result<Answer, Failure> {
    let claude = req.provider == "claude";
    let mut with = Extras { stream: true, count: true, updates: claude && writes_updates(&req.model) };
    let response = loop {
        let response = in_time(START_TIMEOUT, chat_request(req, key, &with).send()).await?;
        let status = response.status();
        if status.is_success() {
            break response;
        }
        let data: Value = serde_json::from_slice(&response.bytes().await?).unwrap_or(Value::Null);
        let message = error_message(&data).unwrap_or_else(|| format!("API error ({})", status.as_u16()));
        let said = message.to_lowercase();
        // The request itself is what it doesn't like.
        if matches!(status.as_u16(), 400 | 404 | 422) {
            let mentions = |words: &[&str]| words.iter().any(|word| said.contains(word));
            if with.updates && mentions(&["display", "beta", "thinking"]) {
                with.updates = false;
                continue;
            }
            if with.stream && with.count && mentions(&["stream_options", "include_usage"]) {
                with.count = false;
                continue;
            }
            if with.stream && mentions(&["stream"]) {
                with.stream = false;
                continue;
            }
            if !claude && !req.tools.is_empty() && mentions(&["tool", "function"]) {
                return Err(Failure::Message("t:agent.noTools".into()));
            }
            let shown = |v: &Value| v["images"].as_array().is_some_and(|i| !i.is_empty());
            let has_images = req.messages.iter().any(|m| shown(m) || m["results"].as_array().into_iter().flatten().any(shown));
            if has_images && mentions(&["image", "vision", "multimodal", "modalit"]) {
                return Err(Failure::Message("t:agent.noImages".into()));
            }
        }
        return Err(Failure::Message(message));
    };
    let answer = read_answer(response, claude, emit).await?;
    if answer.refused {
        return Err(Failure::Message("t:agent.refused".into()));
    }
    Ok(answer)
}

/// Turns a failure without an HTTP answer into something the user can act on. Some internet
/// providers filter domains by answering their DNS with a local address (e.g. Telefónica maps
/// openrouter.ai to 127.9.9.9), which otherwise just looks like a cryptic connection error.
async fn describe(failure: Failure, provider: &str, key: &str) -> String {
    let err = match failure {
        Failure::Message(message) => return message,
        Failure::Timeout => return "t:agent.timeout".into(),
        Failure::Network(err) => err,
    };
    if err.is_builder() {
        return err.to_string();
    }
    if provider == "ollama" {
        return "t:agent.ollamaNotRunning".into();
    }
    let url = if provider == "claude" { "https://api.anthropic.com".into() } else { base_url(provider, key) };
    let host = url.split('/').nth(2).unwrap_or_default().to_string();
    let blocked = match tokio::net::lookup_host((host.as_str(), 443)).await {
        Ok(mut found) => found.next().is_some_and(|a| a.ip().is_loopback() || a.ip().is_unspecified()),
        // DNS itself failed: offline, or the name doesn't resolve at all.
        Err(_) => false,
    };
    format!("t:agent.{}:{host}", if blocked { "networkBlocked" } else { "networkUnreachable" })
}

#[tauri::command]
pub async fn ai_chat(chats: State<'_, Chats>, req: ChatRequest, on_event: Channel<Value>) -> Result<Value, ()> {
    // A key pasted with a stray newline is an invalid header.
    let key = req.api_key.trim().to_string();
    if key.is_empty() && req.provider != "ollama" {
        return Ok(json!({ "success": false, "content": "", "error": "Missing API key" }));
    }
    let abort = Arc::new(Notify::new());
    if let Some(id) = &req.request_id {
        chats.0.lock().unwrap().insert(id.clone(), abort.clone());
    }
    let emit = |event: Value| {
        let _ = on_event.send(event);
    };
    let outcome = tokio::select! {
        result = chat(&req, &key, &emit) => Some(result),
        _ = abort.notified() => None,
    };
    if let Some(id) = &req.request_id {
        chats.0.lock().unwrap().remove(id);
    }
    let error = match outcome {
        Some(Ok(a)) => {
            return Ok(json!({ "success": true, "content": a.text, "truncated": a.truncated, "notes": a.notes, "calls": a.calls, "raw": a.raw, "usage": a.usage }));
        }
        Some(Err(failure)) => describe(failure, &req.provider, &key).await,
        None => "t:agent.timeout".into(),
    };
    Ok(json!({ "success": false, "content": "", "error": error }))
}

#[tauri::command]
pub fn ai_abort(chats: State<Chats>, request_id: String) -> Value {
    if let Some(chat) = chats.0.lock().unwrap().remove(&request_id) {
        chat.notify_one();
    }
    json!({ "success": true })
}

/// Every chat-capable model of a provider, newest first. With a key, the provider's own API says
/// which ones exist; without one the public catalog does. Models released after this version of
/// the app was built show up through both.
async fn list_models(provider: &str, key: &str, paid_tier: bool) -> Result<Vec<ModelOption>, Failure> {
    // Perplexity's /models endpoint lists its separate Agent API, not the Sonar models this app calls.
    if key.is_empty() || provider == "perplexity" {
        return Ok(catalog::catalog_options(provider, paid_tier).await);
    }
    let url = if provider == "claude" { "https://api.anthropic.com/v1/models?limit=1000".into() } else { format!("{}/models", base_url(provider, key)) };
    let (status, ok, data) = send(authorize(client().get(url), provider, key).timeout(MODELS_TIMEOUT)).await?;
    if !ok || data.is_null() {
        return Err(Failure::Message(error_message(&data).unwrap_or_else(|| format!("Models API error ({status})"))));
    }
    let models = [&data, &data["data"], &data["models"]].iter().find_map(|v| v.as_array()).cloned().unwrap_or_default();
    Ok(catalog::live_options(provider, &models, paid_tier).await)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListModelsRequest {
    provider: String,
    #[serde(default)]
    api_key: String,
    #[serde(default)]
    paid_tier: bool,
}

#[tauri::command]
pub async fn ai_list_models(req: ListModelsRequest) -> Value {
    let key = req.api_key.trim();
    match list_models(&req.provider, key, req.paid_tier).await {
        Ok(models) => json!({ "success": true, "models": models }),
        Err(failure) => {
            let error = match failure {
                Failure::Network(err) if err.is_timeout() => "t:agent.timeout".into(),
                other => describe(other, &req.provider, key).await,
            };
            // The key's own list is unavailable: still offer the provider's current models.
            json!({ "success": false, "models": catalog::catalog_options(&req.provider, req.paid_tier).await, "error": error })
        }
    }
}

fn entries(path: &Path, dirs: bool) -> Vec<String> {
    let Ok(read) = fs::read_dir(path) else { return Vec::new() };
    read.flatten().filter(|e| e.file_type().is_ok_and(|t| if dirs { t.is_dir() } else { t.is_file() })).map(|e| e.file_name().to_string_lossy().into_owned()).collect()
}

/// Lists installed models by scanning the Ollama models folder
/// (manifests/<registry>/<namespace>/<model>/<tag>), so no server needs to be running.
fn ollama_models(folder: &str) -> Result<Vec<String>, &'static str> {
    if folder.trim().is_empty() {
        return Err("No models folder configured");
    }
    // Accept either the models folder itself or the parent .ollama folder.
    let root = PathBuf::from(folder.trim());
    let manifests = [root.join("manifests"), root.join("models").join("manifests")]
        .into_iter()
        .find(|p| p.exists())
        .ok_or("Not an Ollama models folder (missing \"manifests\")")?;

    let mut models = Vec::new();
    for registry in entries(&manifests, true) {
        let registry = manifests.join(registry);
        for namespace in entries(&registry, true) {
            let models_dir = registry.join(&namespace);
            for model in entries(&models_dir, true) {
                let name = if namespace == "library" { model.clone() } else { format!("{namespace}/{model}") };
                for tag in entries(&models_dir.join(&model), false) {
                    models.push(if tag == "latest" { name.clone() } else { format!("{name}:{tag}") });
                }
            }
        }
    }
    models.sort_by_cached_key(|m| m.to_lowercase());
    Ok(models)
}

#[tauri::command(async)]
pub fn ai_ollama_local_models(models_folder: String) -> Value {
    match ollama_models(&models_folder) {
        Ok(models) => json!({ "success": true, "models": models }),
        Err(err) => json!({ "success": false, "models": [], "error": err }),
    }
}

/// What a model costs (in dollars per million tokens) and can do, as far as the public catalog knows.
#[tauri::command]
pub async fn ai_model_info(provider: String, model: String) -> Value {
    catalog::model_info(&provider, &model).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conversation() -> Vec<Value> {
        vec![
            json!({ "role": "user", "content": "mira", "images": [{ "mime": "image/png", "data": "QQ==" }] }),
            json!({ "role": "assistant", "content": "", "calls": [{ "id": "1", "name": "read_file", "input": { "path": "a" } }] }),
            json!({ "role": "user", "content": "", "results": [{ "id": "1", "content": "hola", "failed": true }] }),
        ]
    }

    #[test]
    fn the_conversation_for_claude() {
        let out = claude_messages(&conversation());
        assert_eq!(out[0]["content"][0]["source"]["media_type"], "image/png");
        assert_eq!(out[1]["content"], json!([{ "type": "tool_use", "id": "1", "name": "read_file", "input": { "path": "a" } }]));
        assert_eq!(out[2]["content"][0]["is_error"], true);
        assert_eq!(out[2]["content"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn the_conversation_for_the_others() {
        let out = openai_messages(&conversation(), Some(&"sistema".into()));
        assert_eq!(out.iter().map(|m| m["role"].as_str().unwrap()).collect::<Vec<_>>(), ["system", "user", "assistant", "tool"]);
        assert_eq!(out[1]["content"][1]["image_url"]["url"], "data:image/png;base64,QQ==");
        assert_eq!(out[2]["tool_calls"][0]["function"]["arguments"], "{\"path\":\"a\"}");
    }

    #[test]
    fn which_models_write_updates() {
        assert!(writes_updates("claude-opus-5-6") && writes_updates("claude-fable-5") && writes_updates("claude-opus-6"));
        assert!(!writes_updates("claude-opus-5") && !writes_updates("claude-sonnet-4-6") && !writes_updates("claude-haiku-5-5"));
        assert!(!writes_updates("claude-opus-5-20260401"));
    }
}
