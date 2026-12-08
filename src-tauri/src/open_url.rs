//! Opens a web link in the default browser (ARK Shoulder replacement for
//! tauri-plugin-shell). Only `https` links with a host are accepted: no
//! programs, no files, no other schemes.
//!
//! On Windows the link goes to the shell with `ShellExecuteW("open")`, whose
//! return value says whether the default browser really took it (> 32). If
//! the shell refuses, `rundll32 url.dll,FileProtocolHandler` is tried as a
//! second way. Starting `explorer.exe <url>` is not used: it gives no result
//! and on some PCs silently drops long links with a query string.

use crate::user_error::UserError;

/// Checks that `raw` is an `https` link with a host and returns it normalised.
pub fn checked_https(raw: &str, code: &str) -> Result<url::Url, UserError> {
    let url = url::Url::parse(raw).map_err(|e| UserError::because(code, e))?;
    if url.scheme() != "https" || url.host_str().is_none() {
        return Err(UserError::because(code, "only https links can be opened"));
    }
    Ok(url)
}

/// Opens `raw` in the default browser if it is an `https` link with a host.
/// `code` is the error code the window translates if it fails. `Ok` means
/// the shell accepted the link, not only that a process was started.
pub fn open_https(raw: &str, code: &str) -> Result<(), UserError> {
    let url = checked_https(raw, code)?;
    platform::open(url.as_str()).map_err(|reason| {
        log::warn!("open link failed: {reason}");
        UserError::because(code, reason)
    })
}

/// The window's "open this link" (help pages, model pages, links in answers
/// after the user confirmed them).
#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), UserError> {
    open_https(&url, "calendar.openFailed")
}

#[cfg(windows)]
mod platform {
    use std::sync::mpsc;
    use std::time::Duration;

    use windows::core::{w, HSTRING, PCWSTR};
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE};
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    /// How long the shell may take to hand the link to the browser.
    const SHELL_WAIT: Duration = Duration::from_secs(15);

    /// `ShellExecuteW("open", url)` on a thread of its own with COM set up as
    /// the shell wants it. Returns the shell's code (> 32 = accepted).
    fn shell_execute(url: &str) -> Result<isize, String> {
        let url = url.to_string();
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            // SAFETY: COM init and the shell call, paired and on this thread
            // only; `file` outlives the call.
            let code = unsafe {
                let init = CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
                let file = HSTRING::from(url.as_str());
                let result = ShellExecuteW(None, w!("open"), &file, PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL);
                if init.is_ok() {
                    CoUninitialize();
                }
                result.0 as isize
            };
            let _ = tx.send(code);
        });
        rx.recv_timeout(SHELL_WAIT).map_err(|_| "the shell did not answer in time".to_string())
    }

    /// `rundll32 url.dll,FileProtocolHandler <url>`: the other way Windows
    /// opens a link with the default browser.
    fn file_protocol_handler(url: &str) -> Result<(), String> {
        let root = std::env::var_os("SystemRoot").unwrap_or_else(|| std::ffi::OsString::from(r"C:\Windows"));
        let exe = std::path::PathBuf::from(root).join("System32").join("rundll32.exe");
        let status = std::process::Command::new(exe)
            .arg("url.dll,FileProtocolHandler")
            .arg(url)
            .status()
            .map_err(|e| format!("rundll32: {e}"))?;
        if status.success() {
            Ok(())
        } else {
            Err(format!("rundll32 exit {status}"))
        }
    }

    pub fn open(url: &str) -> Result<(), String> {
        match shell_execute(url) {
            Ok(code) if code > 32 => Ok(()),
            first => {
                let first = match first {
                    Ok(code) => format!("ShellExecute code {code}"),
                    Err(e) => e,
                };
                log::warn!("open link: {first}, trying FileProtocolHandler");
                file_protocol_handler(url).map_err(|second| format!("{first}; {second}"))
            }
        }
    }
}

#[cfg(not(windows))]
mod platform {
    /// Development builds on other systems: hand the link to `xdg-open`/`open`.
    pub fn open(url: &str) -> Result<(), String> {
        let opener = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
        let status = std::process::Command::new(opener).arg(url).status().map_err(|e| format!("{opener}: {e}"))?;
        if status.success() {
            Ok(())
        } else {
            Err(format!("{opener} exit {status}"))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_https_links_with_a_host_are_opened() {
        for bad in ["http://example.com", "file:///C:/Windows/system32/calc.exe", "javascript:alert(1)", "https:", "not a url", "ms-settings:privacy"] {
            assert!(open_https(bad, "calendar.openFailed").is_err(), "{bad} must be refused");
        }
    }

    #[test]
    fn a_long_link_with_a_query_string_is_kept_whole() {
        let raw = "https://auth.openai.com/api/accounts/authorize?response_type=code&client_id=dynamic_agent_client&redirect_uri=http%3A%2F%2F127.0.0.1%3A5000%2Fauth%2Fcallback&scope=openid+profile&state=a&nonce=b";
        assert_eq!(checked_https(raw, "x").unwrap().as_str(), raw);
    }
}
