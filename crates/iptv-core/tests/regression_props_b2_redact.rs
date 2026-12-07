//! Property tests for credential redaction bugs fixed in 439dd268 and
//! 01d52158 (logging::redact_url / logging::redact_text). Each test pins one
//! secret shape that used to reach the logs unmasked.

use iptv_core::logging::{redact_text, redact_url};
use proptest::prelude::*;

/// A secret value that cannot collide with the surrounding text.
fn secret() -> impl Strategy<Value = String> {
    "[A-Za-z0-9]{6,14}".prop_map(|s| format!("Qx{s}"))
}

proptest! {
    /// 439dd268: `redact_url` left Stalker serials, device ids, `passwd` and
    /// `access_token` values in the logged URL.
    #[test]
    fn redact_url_masks_stalker_device_params(
        name in prop::sample::select(vec!["passwd", "access_token", "sn", "serial", "device_id", "device_id2"]),
        value in secret(),
        upper in any::<bool>(),
    ) {
        let name = if upper { name.to_ascii_uppercase() } else { name.to_string() };
        let url = format!("http://portal.example/portal.php?type=stb&{name}={value}&action=x");
        let out = redact_url(&url);
        prop_assert!(!out.contains(&value), "{value} in {out}");
        prop_assert!(out.contains("action=x"), "{out}");
    }

    /// 01d52158: `/playlist/{user}/{pass}` and `/play/{user}/{pass}` paths
    /// kept the account in free-text messages.
    #[test]
    fn redact_text_masks_account_paths(
        prefix in prop::sample::select(vec!["playlist", "play", "PLAYLIST"]),
        user in secret(),
        pass in secret(),
        tail in prop::sample::select(vec!["/m3u_plus", "/1.ts", "", "?output=ts"]),
    ) {
        let text = format!("GET http://h.example:8080/{prefix}/{user}/{pass}{tail} failed");
        let out = redact_text(&text);
        prop_assert!(!out.contains(&user) && !out.contains(&pass), "{out}");
    }

    /// 01d52158: a bare MAC address (the Stalker account key) was logged as is.
    #[test]
    fn redact_text_masks_bare_mac_addresses(
        bytes in prop::array::uniform6(any::<u8>()),
        upper in any::<bool>(),
        encoded in any::<bool>(),
    ) {
        let sep = if encoded { "%3A" } else { ":" };
        let mac = bytes
            .iter()
            .map(|b| if upper { format!("{b:02X}") } else { format!("{b:02x}") })
            .collect::<Vec<_>>()
            .join(sep);
        let text = format!("portal answered for {mac} with 401");
        let out = redact_text(&text);
        prop_assert!(!out.contains(&mac), "{out}");
    }

    /// 01d52158: JSON members such as `"password": "..."` (also inside an
    /// escaped JSON string) passed through redaction.
    #[test]
    fn redact_text_masks_json_secret_members(
        key in prop::sample::select(vec!["password", "token", "api_key", "secret", "mac", "sn", "device_id"]),
        value in secret(),
        escaped in any::<bool>(),
        space in prop::sample::select(vec!["", " ", "  "]),
    ) {
        let q = if escaped { "\\\"" } else { "\"" };
        let text = format!("answer {{{q}id{q}:1,{q}{key}{q}:{space}{q}{value}{q}}}");
        let out = redact_text(&text);
        prop_assert!(!out.contains(&value), "{out}");
    }

    /// 01d52158: URL-encoded pairs (`password%3D...`, inside an encoded
    /// redirect target) were not masked.
    #[test]
    fn redact_text_masks_url_encoded_pairs(
        name in prop::sample::select(vec!["password", "username", "token", "mac"]),
        value in secret(),
        lead in prop::sample::select(vec!["%3F", "%26"]),
    ) {
        let text = format!("redirect to http%3A%2F%2Fh%2Fget.php{lead}{name}%3D{value}%26type%3Dm3u");
        let out = redact_text(&text);
        prop_assert!(!out.contains(&value), "{out}");
    }

    /// 01d52158: HTTP Basic credentials stayed in messages (only Bearer was
    /// masked).
    #[test]
    fn redact_text_masks_basic_credentials(token in "[A-Za-z0-9+/]{8,24}={0,2}") {
        let token = format!("Qx{token}");
        let text = format!("Authorization: Basic {token} rejected");
        let out = redact_text(&text);
        prop_assert!(!out.contains(&token), "{out}");
    }
}

/// The concrete cases from the fixes.
#[test]
fn redaction_regression_seeds() {
    let r = redact_url("http://h/portal.php?type=stb&token=abc&sn=X1&device_id=D1");
    assert!(!r.contains("X1") && !r.contains("D1"), "{r}");
    let t = redact_text("http://h:80/playlist/bob/hunter2/m3u_plus mac 00:1A:79:00:00:01");
    assert!(
        !t.contains("bob") && !t.contains("hunter2") && !t.contains("00:1A:79"),
        "{t}"
    );
}
