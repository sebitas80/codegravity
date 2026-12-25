//! Encryption of the saved API keys.
//!
//! On Windows they are protected with DPAPI: only this Windows user on this computer can read them.
//! Versions up to 0.1 were built on Electron, which encrypts with AES-GCM and keeps the
//! (DPAPI-protected) key in its own profile folder; `decrypt_electron` still reads those.

/// Encrypts for the current user. `None` when the system offers no encryption.
#[cfg(windows)]
pub fn encrypt(plain: &[u8]) -> Option<Vec<u8>> {
    dpapi(plain, true)
}

#[cfg(windows)]
pub fn decrypt(data: &[u8]) -> Option<Vec<u8>> {
    dpapi(data, false)
}

#[cfg(windows)]
fn dpapi(input: &[u8], protect: bool) -> Option<Vec<u8>> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB};

    let source = CRYPT_INTEGER_BLOB { cbData: input.len().try_into().ok()?, pbData: input.as_ptr() as *mut u8 };
    let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
    // SAFETY: both blobs outlive the call; the output is copied and then freed as the API requires.
    unsafe {
        let ok = if protect {
            CryptProtectData(&source, null(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out)
        } else {
            CryptUnprotectData(&source, null_mut(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out)
        };
        if ok == 0 || out.pbData.is_null() {
            return None;
        }
        let result = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        LocalFree(out.pbData as _);
        Some(result)
    }
}

/// Reads a blob written by Electron's safeStorage: "v10" + 12-byte nonce + AES-256-GCM ciphertext.
#[cfg(windows)]
pub fn decrypt_electron(data: &[u8]) -> Option<Vec<u8>> {
    use aes_gcm::{aead::Aead, Aes256Gcm, KeyInit, Nonce};
    use base64::{engine::general_purpose::STANDARD, Engine};

    let body = data.strip_prefix(b"v10")?;
    if body.len() < 12 {
        return None;
    }
    let state_path = std::path::Path::new(&std::env::var_os("APPDATA")?).join("codegravity").join("Local State");
    let state: serde_json::Value = serde_json::from_slice(&std::fs::read(state_path).ok()?).ok()?;
    let wrapped = STANDARD.decode(state["os_crypt"]["encrypted_key"].as_str()?).ok()?;
    let key = dpapi(wrapped.strip_prefix(b"DPAPI")?, false)?;
    let (nonce, ciphertext) = body.split_at(12);
    Aes256Gcm::new_from_slice(&key).ok()?.decrypt(Nonce::from_slice(nonce), ciphertext).ok()
}

#[cfg(not(windows))]
pub fn encrypt(_plain: &[u8]) -> Option<Vec<u8>> {
    None
}
#[cfg(not(windows))]
pub fn decrypt(_data: &[u8]) -> Option<Vec<u8>> {
    None
}
#[cfg(not(windows))]
pub fn decrypt_electron(_data: &[u8]) -> Option<Vec<u8>> {
    None
}
