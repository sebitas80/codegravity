//! Keeps every provider's model list current without shipping a new app version.
//!
//! Two sources are combined:
//!  - the provider's own /models endpoint (needs the user's key): the authority on which models
//!    that key can call. A model released today shows up here today.
//!  - models.dev, a public, keyless catalog of every provider's models with release dates, names
//!    and prices. It covers providers with no key yet, and lets the list be sorted newest first.
//!
//! The catalog request carries no key or user data. It is cached on disk, so offline launches
//! still show the last known list.

use crate::config::{config_dir, now_ms, write_atomic};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, value::RawValue, Value};
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;
use std::time::Duration;
use tokio::sync::Mutex;

const CATALOG_URL: &str = "https://models.dev/api.json";
const CATALOG_VERSION: u32 = 2;
const CATALOG_TTL_MS: u64 = 60 * 60_000;
/// After a failed download, wait this long before trying again.
const CATALOG_RETRY_MS: u64 = 5 * 60_000;

/// CodeGravity provider id -> models.dev provider id.
const CATALOG_IDS: &[(&str, &str)] = &[
    ("claude", "anthropic"), ("openai", "openai"), ("gemini", "google"), ("deepseek", "deepseek"), ("qwen", "alibaba"),
    ("kimi", "moonshotai"), ("nvidia", "nvidia"), ("groq", "groq"), ("openrouter", "openrouter"), ("mistral", "mistral"),
    ("cohere", "cohere"), ("xai", "xai"), ("huggingface", "huggingface"), ("perplexity", "perplexity"),
];

#[derive(Serialize, Debug, PartialEq)]
pub struct ModelOption {
    pub id: String,
    pub label: String,
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
struct CatalogModel {
    id: String,
    label: String,
    /// YYYY-MM-DD, or empty when unknown.
    released: String,
    input_cost: Option<f64>,
    output_cost: Option<f64>,
    cache_read_cost: Option<f64>,
    cache_write_cost: Option<f64>,
    /// Whether it can use tools and see images; `None` when the catalog doesn't say.
    tools: Option<bool>,
    images: Option<bool>,
    output: Vec<String>,
    deprecated: bool,
}

type Providers = HashMap<String, Vec<CatalogModel>>;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CatalogFile {
    version: u32,
    #[serde(default)]
    etag: String,
    fetched_at: u64,
    providers: Providers,
}

#[derive(Default)]
struct Cache {
    file: Option<CatalogFile>,
    last_attempt: u64,
}

static CACHE: LazyLock<Mutex<Cache>> = LazyLock::new(Default::default);

fn catalog_path() -> std::path::PathBuf {
    config_dir().join("models-catalog.json")
}

fn read_from_disk() -> Option<CatalogFile> {
    let file: CatalogFile = serde_json::from_slice(&std::fs::read(catalog_path()).ok()?).ok()?;
    (file.version == CATALOG_VERSION).then_some(file)
}

/// Reduces the (large) public catalog to the providers and fields the app uses.
fn parse_catalog(json: &[u8]) -> Providers {
    // Only the wanted providers are parsed; the rest is skipped over.
    let Ok(root) = serde_json::from_slice::<HashMap<String, &RawValue>>(json) else { return Providers::new() };
    let mut out = Providers::new();
    for (ours, theirs) in CATALOG_IDS {
        let Some(provider) = root.get(*theirs).and_then(|raw| serde_json::from_str::<Value>(raw.get()).ok()) else { continue };
        let Some(models) = provider["models"].as_object() else { continue };
        let models = models.iter().map(|(key, m)| CatalogModel {
            id: m["id"].as_str().unwrap_or(key).into(),
            label: m["name"].as_str().unwrap_or(key).into(),
            released: m["release_date"].as_str().unwrap_or_default().into(),
            input_cost: m["cost"]["input"].as_f64(),
            output_cost: m["cost"]["output"].as_f64(),
            cache_read_cost: m["cost"]["cache_read"].as_f64(),
            cache_write_cost: m["cost"]["cache_write"].as_f64(),
            tools: m["tool_call"].as_bool(),
            images: strings(&m["modalities"]["input"]).map(|kinds| kinds.iter().any(|kind| kind == "image")),
            output: strings(&m["modalities"]["output"]).unwrap_or_default(),
            deprecated: m["status"] == "deprecated",
        });
        out.insert(ours.to_string(), models.collect());
    }
    out
}

fn strings(value: &Value) -> Option<Vec<String>> {
    Some(value.as_array()?.iter().filter_map(|v| v.as_str()).map(str::to_string).collect())
}

/// The refreshed catalog, or `None` when it couldn't be downloaded or understood.
async fn download(current: Option<&CatalogFile>) -> Option<CatalogFile> {
    let mut request = crate::ai::client().get(CATALOG_URL).timeout(Duration::from_secs(20));
    if let Some(file) = current.filter(|f| !f.etag.is_empty()) {
        request = request.header("If-None-Match", &file.etag);
    }
    let response = request.send().await.ok()?;
    if let (304, Some(file)) = (response.status().as_u16(), current) {
        return Some(CatalogFile { version: CATALOG_VERSION, etag: file.etag.clone(), fetched_at: now_ms(), providers: file.providers.clone() });
    }
    if !response.status().is_success() {
        return None;
    }
    let etag = response.headers().get("etag").and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
    let providers = parse_catalog(&response.bytes().await.ok()?);
    (!providers.is_empty()).then(|| CatalogFile { version: CATALOG_VERSION, etag, fetched_at: now_ms(), providers })
}

/// Catalog entries for one provider: refreshed when over an hour old, else (or when offline) the
/// last known copy. The lock is held while downloading, so simultaneous callers share one download.
async fn catalog_for(provider: &str) -> Vec<CatalogModel> {
    let mut cache = CACHE.lock().await;
    if cache.file.is_none() {
        cache.file = read_from_disk();
    }
    let now = now_ms();
    let stale = cache.file.as_ref().is_none_or(|f| now.saturating_sub(f.fetched_at) > CATALOG_TTL_MS);
    if stale && now.saturating_sub(cache.last_attempt) > CATALOG_RETRY_MS {
        cache.last_attempt = now;
        if let Some(file) = download(cache.file.as_ref()).await {
            // The copy on disk is only an optimization: failing to write it doesn't matter.
            if let Ok(data) = serde_json::to_vec(&file) {
                let _ = write_atomic(&catalog_path(), &data);
            }
            cache.file = Some(file);
        }
    }
    cache.file.as_ref().and_then(|f| f.providers.get(provider)).cloned().unwrap_or_default()
}

pub async fn model_info(provider: &str, model: &str) -> Value {
    if !CATALOG_IDS.iter().any(|(ours, _)| *ours == provider) {
        return Value::Null;
    }
    let found = catalog_for(provider).await.into_iter().find(|m| m.id == model);
    found.map_or(Value::Null, |m| {
        json!({
            "input": m.input_cost, "output": m.output_cost, "cacheRead": m.cache_read_cost, "cacheWrite": m.cache_write_cost,
            "tools": m.tools, "images": m.images,
        })
    })
}

fn pattern(alternatives: &[&str]) -> Regex {
    Regex::new(&alternatives.join("|")).expect("valid pattern")
}

/// Model families that exist in a provider's catalog but don't answer a text chat request
/// (embeddings, speech, image and video generation, moderation classifiers, legacy completions):
/// choosing one would only give an "API error (404)" on the first message.
static UNIVERSAL_DENY: LazyLock<Regex> = LazyLock::new(|| {
    pattern(&[
        "embed", "rerank", "whisper", "(^|[-/])tts(-|$)", "dall-e", "moderat", "(^|/)(imagen|veo|sora|lyria)", ":batch$", "realtime",
        "guard", "^aqa$", "transcribe", "-safety", "(^|-)audio(-|$)", "-image(-|$)", "orpheus", "imagine", "(^|-)ocr(-|$)", "(^|-)asr(-|$)",
    ])
});
/// "-pro", "codex" and "deep-research" models only work through the Responses API; the first ones only through /completions.
static OPENAI_DENY: LazyLock<Regex> = LazyLock::new(|| {
    pattern(&["^gpt-3\\.5-turbo-instruct", "^davinci", "^babbage", "^curie", "^ada-", "computer-use", "-pro(-|$)", "codex", "deep-research"])
});
/// Live, omni and robotics models use the bidirectional or media APIs.
static GEMINI_DENY: LazyLock<Regex> =
    LazyLock::new(|| pattern(&["(^|-)live(-|$)", "-omni", "nano-banana", "robotics", "computer-use", "deep-research"]));
/// DashScope also serves image (wan), speech (cosyvoice, sambert) and speech recognition (paraformer) models.
static QWEN_DENY: LazyLock<Regex> =
    LazyLock::new(|| pattern(&["^wan", "^cosyvoice", "^sambert", "^paraformer", "-omni", "-mt-", "livetranslate"]));
static GEMINI_PRO: LazyLock<Regex> = LazyLock::new(|| pattern(&["(^|-)pro(-|$)"]));
static GROQ_PREVIEW: LazyLock<Regex> = LazyLock::new(|| pattern(&["preview", "beta"]));
static PARAMETER_COUNT: LazyLock<Regex> = LazyLock::new(|| pattern(&["([0-9]{2,4})b\\b"]));

/// `raw` is the provider's own description of the model, or null when only the catalog knows it.
fn is_chat_model(provider: &str, id: &str, raw: &Value, known: Option<&CatalogModel>) -> bool {
    let id = id.to_lowercase();
    let denied = match provider {
        "openai" => OPENAI_DENY.is_match(&id),
        "gemini" => GEMINI_DENY.is_match(&id),
        "qwen" => QWEN_DENY.is_match(&id),
        "groq" => raw["active"] == false,
        _ => false,
    };
    if id.is_empty() || denied || UNIVERSAL_DENY.is_match(&id) {
        return false;
    }
    let architecture = &raw["architecture"];
    let output = strings(&architecture["output_modalities"])
        .or_else(|| Some(architecture["modality"].as_str()?.split("->").nth(1)?.split('+').map(str::to_string).collect()))
        .or_else(|| known.map(|k| k.output.clone()))
        .unwrap_or_default();
    output.is_empty() || output.iter().any(|o| o == "text")
}

/// Whether a model is reasonably usable on a free-tier key.
///
///  - OpenRouter reports prices, so this is exact: $0 in and out means free.
///  - Gemini's API doesn't. On Google's pricing page the cheaper models have a free tier and the
///    premium ones don't, so a known price decides, and the name only when there's no price yet.
///  - Groq and NVIDIA give every key the same catalog, limited by rate or credits: a best-effort
///    guess (preview tags on Groq, very large models on NVIDIA).
fn is_free_tier_model(provider: &str, id: &str, raw: &Value, known: Option<&CatalogModel>) -> bool {
    let id = id.to_lowercase();
    match provider {
        "openrouter" => match raw["pricing"].as_object() {
            None => known.is_some_and(|k| k.input_cost == Some(0.0) && k.output_cost == Some(0.0)),
            Some(pricing) => ["prompt", "completion"].iter().all(|k| match pricing.get(*k) {
                None | Some(Value::Null) => true,
                Some(price) => price.as_str().and_then(|p| p.parse().ok()).or(price.as_f64()) == Some(0.0),
            }),
        },
        "gemini" if id.starts_with("gemma") => true,
        "gemini" if GEMINI_PRO.is_match(&id) => false,
        "gemini" => known.and_then(|k| k.output_cost).map_or(id.contains("flash"), |cost| cost < 10.0),
        "groq" => !GROQ_PREVIEW.is_match(&id),
        "nvidia" => PARAMETER_COUNT.captures(&id).and_then(|c| c[1].parse::<u32>().ok()).unwrap_or(0) < 190,
        _ => true,
    }
}

struct Entry {
    id: String,
    label: String,
    released: String,
    cost: f64,
    deprecated: bool,
}

/// Newest first; models released together go from the most capable (priciest) down. Retiring and undated models go last.
fn sorted_options(mut entries: Vec<Entry>) -> Vec<ModelOption> {
    entries.sort_by(|a, b| {
        a.deprecated
            .cmp(&b.deprecated)
            .then_with(|| b.released.cmp(&a.released))
            .then_with(|| b.cost.total_cmp(&a.cost))
            .then_with(|| a.id.len().cmp(&b.id.len()))
            .then_with(|| a.id.cmp(&b.id))
    });
    let mut seen = HashSet::new();
    entries.retain(|e| seen.insert(e.id.clone()));

    let mut label_count: HashMap<String, usize> = HashMap::new();
    for entry in &entries {
        *label_count.entry(entry.label.clone()).or_default() += 1;
    }
    let label = |e: &Entry| if label_count[&e.label] > 1 { format!("{} ({})", e.label, e.id) } else { e.label.clone() };
    entries.iter().map(|e| ModelOption { id: e.id.clone(), label: label(e) }).collect()
}

/// The list for a provider with no live endpoint or no key yet: whatever the public catalog knows.
pub async fn catalog_options(provider: &str, paid_tier: bool) -> Vec<ModelOption> {
    let mut usable = catalog_for(provider).await;
    usable.retain(|m| is_chat_model(provider, &m.id, &Value::Null, Some(m)) && (paid_tier || is_free_tier_model(provider, &m.id, &Value::Null, Some(m))));
    // Retiring models are only offered when the provider has nothing else.
    if usable.iter().any(|m| !m.deprecated) {
        usable.retain(|m| !m.deprecated);
    }
    let entry = |m: CatalogModel| Entry { id: m.id, label: m.label, released: m.released, cost: m.output_cost.unwrap_or(0.0), deprecated: m.deprecated };
    sorted_options(usable.into_iter().map(entry).collect())
}

/// Turns a provider's live model list into the final one, using the catalog for dates, names and prices.
pub async fn live_options(provider: &str, raw: &[Value], paid_tier: bool) -> Vec<ModelOption> {
    build_live_options(provider, raw, paid_tier, &catalog_for(provider).await)
}

fn build_live_options(provider: &str, raw: &[Value], paid_tier: bool, catalog: &[CatalogModel]) -> Vec<ModelOption> {
    let known: HashMap<&str, &CatalogModel> = catalog.iter().map(|m| (m.id.as_str(), m)).collect();
    // Some APIs (Mistral, NVIDIA) stamp every model with one same placeholder date: that's no date at all.
    let dates: HashSet<String> = raw.iter().map(api_date).collect();

    let mut entries = Vec::new();
    for model in raw {
        // Cohere lists its models under `name`; Gemini prefixes ids with "models/".
        let id = model["id"].as_str().or(model["name"].as_str()).unwrap_or_default();
        let id = id.strip_prefix("models/").unwrap_or(id);
        let info = known.get(id).copied();
        if !is_chat_model(provider, id, model, info) || !(paid_tier || is_free_tier_model(provider, id, model, info)) {
            continue;
        }
        let label = info.map(|i| i.label.as_str()).or(model["display_name"].as_str()).or(model["name"].as_str()).unwrap_or(id);
        let released = info.map(|i| i.released.clone()).filter(|r| !r.is_empty());
        entries.push(Entry {
            id: id.into(),
            label: label.into(),
            released: released.unwrap_or_else(|| if dates.len() > 1 { api_date(model) } else { String::new() }),
            cost: info.and_then(|i| i.output_cost).unwrap_or(0.0),
            deprecated: info.is_some_and(|i| i.deprecated),
        });
    }
    sorted_options(entries)
}

/// YYYY-MM-DD from `created_at` (ISO date, Anthropic) or `created` (Unix seconds, OpenAI-style).
fn api_date(model: &Value) -> String {
    if let Some(date) = model["created_at"].as_str() {
        return date.get(..10).unwrap_or_default().into();
    }
    match model["created"].as_f64() {
        Some(seconds) if seconds > 0.0 => iso_date(seconds as i64 / 86_400),
        _ => String::new(),
    }
}

/// Civil date of a number of days since 1970 (Howard Hinnant's algorithm).
fn iso_date(days: i64) -> String {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ids(options: Vec<ModelOption>) -> Vec<String> {
        options.into_iter().map(|o| o.id).collect()
    }

    #[test]
    fn dates() {
        assert_eq!(iso_date(0), "1970-01-01");
        assert_eq!(iso_date(19_782), "2024-02-29");
        assert_eq!(api_date(&json!({ "created_at": "2026-05-01T00:00:00Z" })), "2026-05-01");
    }

    #[test]
    fn a_model_the_catalog_does_not_know_yet_comes_first() {
        let catalog = [CatalogModel { id: "claude-old".into(), label: "Claude Old".into(), released: "2025-01-01".into(), ..Default::default() }];
        let raw = [
            json!({ "id": "claude-old", "created_at": "2025-01-01T00:00:00Z" }),
            json!({ "id": "claude-new", "display_name": "Claude New", "created_at": "2026-12-01T00:00:00Z" }),
        ];
        assert_eq!(ids(build_live_options("claude", &raw, true, &catalog)), ["claude-new", "claude-old"]);
    }

    #[test]
    fn only_chat_models() {
        let raw = ["gpt-9", "gpt-9-pro", "text-embedding-3", "whisper-1", "tts-1", "gpt-image-1", "sora-2"].map(|id| json!({ "id": id }));
        assert_eq!(ids(build_live_options("openai", &raw, true, &[])), ["gpt-9"]);
        let raw = [json!({ "id": "a", "architecture": { "modality": "text->image" } }), json!({ "id": "b", "architecture": { "modality": "text+image->text" } })];
        assert_eq!(ids(build_live_options("openrouter", &raw, true, &[])), ["b"]);
    }

    #[test]
    fn free_tier() {
        let raw = [json!({ "id": "free", "pricing": { "prompt": "0", "completion": "0" } }), json!({ "id": "paid", "pricing": { "prompt": "0.1", "completion": "0" } })];
        assert_eq!(ids(build_live_options("openrouter", &raw, false, &[])), ["free"]);
        let raw = ["models/gemini-3-flash", "models/gemini-3-pro"].map(|id| json!({ "id": id }));
        assert_eq!(ids(build_live_options("gemini", &raw, false, &[])), ["gemini-3-flash"]);
        assert!(!is_free_tier_model("nvidia", "big-405b", &Value::Null, None));
    }

    #[test]
    fn repeated_labels_show_the_id() {
        let raw = [json!({ "id": "x-1", "display_name": "X" }), json!({ "id": "x-2", "display_name": "X" })];
        let labels: Vec<String> = build_live_options("mistral", &raw, true, &[]).into_iter().map(|o| o.label).collect();
        assert_eq!(labels, ["X (x-1)", "X (x-2)"]);
    }

    #[test]
    fn catalog_is_reduced_to_known_providers() {
        let json = br#"{"unknown":{"models":[1]},"anthropic":{"models":{"m":{"name":"M","release_date":"2026-01-01","cost":{"input":1,"output":2},"modalities":{"output":["text"]},"status":"deprecated"}}}}"#;
        let providers = parse_catalog(json);
        assert_eq!(providers.len(), 1);
        let model = &providers["claude"][0];
        assert_eq!((model.id.as_str(), model.output_cost, model.deprecated), ("m", Some(2.0), true));
    }
}
