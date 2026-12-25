//! Calls to the AI providers.
//!
//! Errors the interface translates use the form `t:<key>[:<detail>]`.

use crate::catalog::{self, ModelOption};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::State;
use tokio::sync::Notify;

/// Current models think before answering and may rewrite whole files, which routinely takes over a minute.
const CHAT_TIMEOUT: Duration = Duration::from_secs(240);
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
}

enum Failure {
    Message(String),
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

fn joined_text(parts: &Value) -> String {
    let parts = parts.as_array().map(Vec::as_slice).unwrap_or_default();
    parts.iter().filter(|p| p["type"] == "text").filter_map(|p| p["text"].as_str()).collect()
}

fn refused() -> Failure {
    Failure::Message("t:agent.refused".into())
}

/// The answer's text, and whether the model hit its output limit (so the text ends mid-way).
async fn chat(req: &ChatRequest, key: &str) -> Result<(String, bool), Failure> {
    if req.provider == "claude" {
        let mut body = json!({
            "model": req.model,
            // Thinking counts towards this limit too.
            "max_tokens": 16000,
            "messages": req.messages,
        });
        if let Some(system) = &req.system {
            body["system"] = json!(system);
        }
        let request = client().post("https://api.anthropic.com/v1/messages").header("content-type", "application/json").body(body.to_string());
        let (status, ok, data) = send(authorize(request, "claude", key)).await?;
        if !ok || data.is_null() {
            return Err(Failure::Message(error_message(&data).unwrap_or_else(|| format!("Anthropic API error ({status})"))));
        }
        if data["stop_reason"] == "refusal" {
            return Err(refused());
        }
        return Ok((joined_text(&data["content"]), data["stop_reason"] == "max_tokens"));
    }

    let mut messages = req.messages.clone();
    if let Some(system) = req.system.as_ref().filter(|s| !s.is_empty()) {
        messages.insert(0, json!({ "role": "system", "content": system }));
    }
    let request = client()
        .post(format!("{}/chat/completions", base_url(&req.provider, key)))
        .header("content-type", "application/json")
        .body(json!({ "model": req.model, "messages": messages }).to_string());
    let (status, ok, data) = send(authorize(request, &req.provider, key)).await?;

    let choice = &data["choices"][0];
    // OpenRouter reports some upstream failures as HTTP 200 with an `error` and no choices.
    if !ok || data.is_null() || (choice.is_null() && error_message(&data).is_some()) {
        return Err(Failure::Message(error_message(&data).unwrap_or_else(|| format!("API error ({status})"))));
    }
    // Mistral's reasoning models answer with a list of parts instead of a string.
    let raw = &choice["message"]["content"];
    let content = raw.as_str().map(str::to_string).unwrap_or_else(|| joined_text(raw));
    if content.is_empty() && choice["finish_reason"] == "content_filter" {
        return Err(refused());
    }
    Ok((content, choice["finish_reason"] == "length"))
}

/// Turns a failure without an HTTP answer into something the user can act on. Some internet
/// providers filter domains by answering their DNS with a local address (e.g. Telefónica maps
/// openrouter.ai to 127.9.9.9), which otherwise just looks like a cryptic connection error.
async fn describe(failure: Failure, provider: &str, key: &str) -> String {
    let err = match failure {
        Failure::Message(message) => return message,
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
pub async fn ai_chat(chats: State<'_, Chats>, req: ChatRequest) -> Result<Value, ()> {
    // A key pasted with a stray newline is an invalid header.
    let key = req.api_key.trim().to_string();
    if key.is_empty() && req.provider != "ollama" {
        return Ok(json!({ "success": false, "content": "", "error": "Missing API key" }));
    }
    let abort = Arc::new(Notify::new());
    if let Some(id) = &req.request_id {
        chats.0.lock().unwrap().insert(id.clone(), abort.clone());
    }
    let outcome = tokio::select! {
        result = chat(&req, &key) => Some(result),
        _ = abort.notified() => None,
        _ = tokio::time::sleep(CHAT_TIMEOUT) => None,
    };
    if let Some(id) = &req.request_id {
        chats.0.lock().unwrap().remove(id);
    }
    let error = match outcome {
        Some(Ok((content, truncated))) => return Ok(json!({ "success": true, "content": content, "truncated": truncated })),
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
