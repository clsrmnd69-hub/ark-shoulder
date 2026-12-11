// Sub-PRD 3: Audio device enumeration and monitoring

use cpal::traits::{DeviceTrait, HostTrait};

use super::{AudioDevice, AudioDeviceList};

/// Display name of a cpal device (the friendly name on Windows). Device IDs
/// saved in settings are these names, so keep them stable across cpal upgrades.
pub fn device_name(device: &cpal::Device) -> Result<String, cpal::Error> {
    device.description().map(|d| d.name().to_string())
}

/// Which list a device belongs in. Most hosts list devices as they are, but
/// PipeWire (Linux) also lists every output (sink) as input-capable, so that an
/// input stream can record what plays to it, adds `default_*` placeholders, and
/// lists other apps' playback and recording streams. A sound card's speaker and
/// mic often share one name there, and devices are saved and found by name, so
/// a "microphone" could open the speaker and record what plays (silence in a
/// room). Under PipeWire the microphones are the input-only devices and the
/// outputs are the sinks. The cost: a "Pro Audio" duplex node, rare, is offered
/// as an output only.
fn belongs_in_list(pipewire: bool, name: &str, direction: cpal::DeviceDirection, input: bool) -> bool {
    if !pipewire {
        return true;
    }
    if matches!(name, "default_input" | "default_output" | "default_sink") {
        return false;
    }
    match direction {
        cpal::DeviceDirection::Input => input,
        // Sinks; an input stream on one records what plays to it.
        cpal::DeviceDirection::Duplex => !input,
        // Other apps' playback streams: nothing to record from.
        _ => false,
    }
}

/// Whether `host` is PipeWire, which `belongs_in_list` sorts.
fn is_pipewire(host: &cpal::Host) -> bool {
    #[cfg(target_os = "linux")]
    {
        host.id() == cpal::HostId::PipeWire
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = host;
        false
    }
}

/// `device`'s name if it belongs in the input (`input`) or output list.
fn listed_name(device: &cpal::Device, pipewire: bool, input: bool) -> Result<Option<String>, cpal::Error> {
    let description = device.description()?;
    let name = description.name().to_string();
    Ok(belongs_in_list(pipewire, &name, description.direction(), input).then_some(name))
}

/// Enumerate all available audio input and output devices.
/// Returns an AudioDeviceList with input devices (microphones) and
/// output devices (speakers/headphones, relevant for system audio loopback).
pub fn enumerate_devices() -> Result<AudioDeviceList, String> {
    let host = cpal::default_host();
    let pipewire = is_pipewire(&host);

    // Get default devices for marking
    let default_input_name = host
        .default_input_device()
        .and_then(|d| device_name(&d).ok());

    let default_output_name = host
        .default_output_device()
        .and_then(|d| device_name(&d).ok());

    // Enumerate input devices
    let mut inputs = Vec::new();
    match host.input_devices() {
        Ok(devices) => {
            for device in devices {
                let name = match listed_name(&device, pipewire, true) {
                    Ok(Some(n)) => n,
                    Ok(None) => continue,
                    Err(e) => {
                        log::warn!("Failed to get input device name: {}", e);
                        continue;
                    }
                };

                let is_default = default_input_name
                    .as_ref()
                    .map(|d| d == &name)
                    .unwrap_or(false);

                inputs.push(AudioDevice {
                    id: name.clone(),
                    name: name.clone(),
                    is_input: true,
                    is_default,
                });
            }
        }
        Err(e) => {
            log::warn!("Failed to enumerate input devices: {}", e);
        }
    }

    // Enumerate output devices
    let mut outputs = Vec::new();
    match host.output_devices() {
        Ok(devices) => {
            for device in devices {
                let name = match listed_name(&device, pipewire, false) {
                    Ok(Some(n)) => n,
                    Ok(None) => continue,
                    Err(e) => {
                        log::warn!("Failed to get output device name: {}", e);
                        continue;
                    }
                };

                let is_default = default_output_name
                    .as_ref()
                    .map(|d| d == &name)
                    .unwrap_or(false);

                outputs.push(AudioDevice {
                    id: name.clone(),
                    name: name.clone(),
                    is_input: false,
                    is_default,
                });
            }
        }
        Err(e) => {
            log::warn!("Failed to enumerate output devices: {}", e);
        }
    }

    log::info!(
        "Enumerated {} input and {} output devices",
        inputs.len(),
        outputs.len()
    );

    // What "default" really opens (see `find_input_device`), so the window can say it.
    let default_mic = {
        let names: Vec<&str> = inputs.iter().map(|d| d.name.as_str()).collect();
        let communications = super::device_default::default_communications_capture_name();
        default_mic_in_use(&names, communications.as_deref(), default_input_name.as_deref())
    };

    Ok(AudioDeviceList { inputs, outputs, default_mic_in_use: default_mic })
}

/// Words that name a headset microphone in Windows (English and Italian names, Bluetooth hands-free).
const HEADSET_WORDS: [&str; 9] = ["headset", "hands-free", "handsfree", "auricolar", "cuffi", "airpods", "buds", "bluetooth", "earphone"];

/// Words of the computer's own sound card. Its jack input is often named
/// "Headset Microphone (Realtek...)" even with nothing plugged in.
const BUILT_IN_CARD_WORDS: [&str; 10] = [
    "realtek",
    "high definition audio",
    "conexant",
    "synaptics",
    "cirrus logic",
    "idt high definition",
    "via hd audio",
    "smart sound",
    "senary",
    "sound blaster",
];

/// The name says headset (or Bluetooth hands-free).
pub fn looks_like_headset(name: &str) -> bool {
    let low = name.to_lowercase();
    HEADSET_WORDS.iter().any(|w| low.contains(w))
}

/// An input of the computer's own sound card (a jack, the built-in mic).
fn is_built_in_card(name: &str) -> bool {
    let low = name.to_lowercase();
    BUILT_IN_CARD_WORDS.iter().any(|w| low.contains(w))
}

/// The headset to use when the person left the microphone on "default", or None
/// to use the default microphone:
/// 1. the Windows default COMMUNICATIONS microphone, when it is a headset (Windows
///    was told so, even for a jack of the built-in card);
/// 2. otherwise the ONE connected headset that is not a jack of the built-in card;
/// 3. none, or two or more of them: no guess, the default microphone.
pub fn pick_headset<'a>(names: &[&'a str], communications_default: Option<&str>) -> Option<&'a str> {
    if let Some(comm) = communications_default {
        if let Some(found) = names.iter().copied().find(|n| *n == comm && looks_like_headset(n)) {
            return Some(found);
        }
    }
    let mut candidates = names.iter().copied().filter(|n| looks_like_headset(n) && !is_built_in_card(n));
    let first = candidates.next()?;
    if candidates.next().is_some() {
        return None;
    }
    Some(first)
}

/// The name of the microphone opened for "default": the headset picked by
/// `pick_headset`, else the default input.
pub fn default_mic_in_use(input_names: &[&str], communications_default: Option<&str>, default_input: Option<&str>) -> Option<String> {
    pick_headset(input_names, communications_default)
        .or(default_input)
        .map(str::to_string)
}

/// A connected headset microphone, used instead of the default one when the person left "default".
fn connected_headset_input(host: &cpal::Host) -> Option<cpal::Device> {
    let pipewire = is_pipewire(host);
    let devices: Vec<(String, cpal::Device)> = host
        .input_devices()
        .ok()?
        .filter_map(|d| match listed_name(&d, pipewire, true) {
            Ok(Some(name)) => Some((name, d)),
            _ => None,
        })
        .collect();
    let communications = super::device_default::default_communications_capture_name();
    let chosen = {
        let names: Vec<&str> = devices.iter().map(|(n, _)| n.as_str()).collect();
        pick_headset(&names, communications.as_deref())?.to_string()
    };
    log::info!("Headset found, used as microphone: {}", chosen);
    devices.into_iter().find(|(n, _)| *n == chosen).map(|(_, d)| d)
}

/// Find a cpal input device by its name/ID.
/// If device_id is "default" or empty, returns the default input device.
pub fn find_input_device(device_id: &str) -> Result<cpal::Device, String> {
    let host = cpal::default_host();

    if device_id.is_empty() || device_id == "default" {
        // ARK Shoulder: a headset that is switched on (e.g. "Wireless Stereo Headset") is used
        // on its own, so nobody has to pick it in the settings. Without one, as before.
        if let Some(device) = connected_headset_input(&host) {
            return Ok(device);
        }
        return host
            .default_input_device()
            .ok_or_else(|| "No default input device available".to_string());
    }

    let pipewire = is_pipewire(&host);
    let devices = host
        .input_devices()
        .map_err(|e| format!("Failed to enumerate input devices: {}", e))?;

    for device in devices {
        if let Ok(Some(name)) = listed_name(&device, pipewire, true) {
            if name == device_id {
                return Ok(device);
            }
        }
    }

    Err(format!("Input device '{}' not found", device_id))
}

/// Find a cpal output device by its name/ID.
/// If device_id is "default" or empty, returns the default output device.
pub fn find_output_device(device_id: &str) -> Result<cpal::Device, String> {
    let host = cpal::default_host();

    if device_id.is_empty() || device_id == "default" {
        return host
            .default_output_device()
            .ok_or_else(|| "No default output device available".to_string());
    }

    let pipewire = is_pipewire(&host);
    let devices = host
        .output_devices()
        .map_err(|e| format!("Failed to enumerate output devices: {}", e))?;

    for device in devices {
        if let Ok(Some(name)) = listed_name(&device, pipewire, false) {
            if name == device_id {
                return Ok(device);
            }
        }
    }

    Err(format!("Output device '{}' not found", device_id))
}

/// Test whether an audio device can be opened successfully.
/// Returns Ok(true) if the device works, Ok(false) or Err if not.
pub fn test_device(device_id: &str) -> Result<bool, String> {
    // Try as input device first
    if let Ok(device) = find_input_device(device_id) {
        match device.default_input_config() {
            Ok(config) => {
                log::info!("Input device '{}' supports config: {:?}", device_id, config);
                return Ok(true);
            }
            Err(e) => {
                log::warn!("Input device '{}' config error: {}", device_id, e);
            }
        }
    }

    // Then try as output device
    if let Ok(device) = find_output_device(device_id) {
        match device.default_output_config() {
            Ok(config) => {
                log::info!("Output device '{}' supports config: {:?}", device_id, config);
                return Ok(true);
            }
            Err(e) => {
                log::warn!("Output device '{}' config error: {}", device_id, e);
            }
        }
    }

    Ok(false)
}

#[cfg(test)]
mod tests {
    use super::belongs_in_list;
    use cpal::DeviceDirection::{Duplex, Input, Output};

    #[test]
    fn other_hosts_list_every_device_as_it_is() {
        for direction in [Input, Output, Duplex] {
            assert!(belongs_in_list(false, "Built-in Audio Analog Stereo", direction, true));
            assert!(belongs_in_list(false, "Built-in Audio Analog Stereo", direction, false));
        }
    }

    /// A card's speaker (a duplex sink) and mic (an input source) share a name:
    /// the mic list has only the mic, the output list only the speaker.
    #[test]
    fn under_pipewire_a_speaker_is_never_a_microphone() {
        let name = "Built-in Audio Analog Stereo";
        assert!(belongs_in_list(true, name, Input, true));
        assert!(!belongs_in_list(true, name, Input, false));
        assert!(belongs_in_list(true, name, Duplex, false));
        assert!(!belongs_in_list(true, name, Duplex, true));
    }

    #[test]
    fn under_pipewire_placeholders_and_playback_streams_are_left_out() {
        for name in ["default_input", "default_output", "default_sink"] {
            for direction in [Input, Output, Duplex] {
                assert!(!belongs_in_list(true, name, direction, true), "{name}");
                assert!(!belongs_in_list(true, name, direction, false), "{name}");
            }
        }
        assert!(!belongs_in_list(true, "Firefox", Output, false));
        assert!(!belongs_in_list(true, "Firefox", Output, true));
    }

    /// Against the session's real audio host: every microphone NexQ lists opens
    /// an input-only device, never a speaker of the same name. Under PipeWire,
    /// with a speaker and a mic that share a name:
    /// `cargo test --lib live_microphones_open_microphones -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn live_microphones_open_microphones() {
        use cpal::traits::{DeviceTrait, HostTrait};
        let host = cpal::default_host();
        println!("host: {:?}", host.id());
        for device in host.input_devices().unwrap() {
            let d = device.description().unwrap();
            println!("cpal input_devices(): {:?} {:?}", d.name(), d.direction());
        }
        let list = super::enumerate_devices().unwrap();
        println!("NexQ microphones: {:?}", list.inputs.iter().map(|d| &d.name).collect::<Vec<_>>());
        println!("NexQ outputs: {:?}", list.outputs.iter().map(|d| &d.name).collect::<Vec<_>>());
        assert!(!list.inputs.is_empty(), "no microphone found");
        for mic in &list.inputs {
            let opened = super::find_input_device(&mic.id).unwrap().description().unwrap().direction();
            println!("find_input_device({:?}) opens a {:?} device", mic.id, opened);
            if super::is_pipewire(&host) {
                assert_eq!(opened, Input, "{} opened a non-microphone", mic.id);
            }
        }
    }
}

#[cfg(test)]
mod headset_tests {
    use super::{default_mic_in_use, pick_headset};

    #[test]
    fn finds_the_headset_of_papa() {
        let names = ["Microfono (Realtek(R) Audio)", "Auricolare (Wireless Stereo Headset)"];
        assert_eq!(pick_headset(&names, None), Some("Auricolare (Wireless Stereo Headset)"));
        assert_eq!(
            pick_headset(&["Headset (Buds2 Hands-Free AG Audio)"], Some("Microfono (Realtek(R) Audio)")),
            Some("Headset (Buds2 Hands-Free AG Audio)")
        );
    }

    #[test]
    fn no_headset_means_default() {
        assert_eq!(pick_headset(&["Microfono (Realtek(R) Audio)", "Microphone Array (Intel)"], None), None);
        assert_eq!(pick_headset(&[], Some("Microfono (Realtek(R) Audio)")), None);
    }

    /// The built-in card's jack is called "Headset Microphone" even with nothing plugged in.
    #[test]
    fn the_jack_of_the_built_in_card_is_not_a_headset() {
        for jack in [
            "Headset Microphone (Realtek(R) Audio)",
            "Microfono auricolare (Realtek High Definition Audio)",
            "Headset Microphone (2- High Definition Audio Device)",
            "Headset Microphone (Conexant SmartAudio HD)",
        ] {
            assert_eq!(pick_headset(&["Microphone Array (Intel® Smart Sound)", jack], None), None, "{jack}");
        }
        // Next to a real headset, the headset wins.
        let names = ["Headset Microphone (Realtek(R) Audio)", "Auricolare (Wireless Stereo Headset)"];
        assert_eq!(pick_headset(&names, None), Some("Auricolare (Wireless Stereo Headset)"));
    }

    /// Windows' microphone for calls is a jack headset: it was set on purpose, it is used.
    #[test]
    fn the_windows_communications_microphone_wins_when_it_is_a_headset() {
        let names = ["Headset Microphone (Realtek(R) Audio)", "Microfono (Realtek(R) Audio)"];
        assert_eq!(
            pick_headset(&names, Some("Headset Microphone (Realtek(R) Audio)")),
            Some("Headset Microphone (Realtek(R) Audio)")
        );
        // Not a headset: no override from it.
        assert_eq!(pick_headset(&names, Some("Microfono (Realtek(R) Audio)")), None);
        // A name not in the list (unplugged) is ignored.
        assert_eq!(pick_headset(&["Auricolare (Jabra Evolve2)"], Some("Headset (AirPods)")), Some("Auricolare (Jabra Evolve2)"));
    }

    /// Two headsets: no guess, the default; unless Windows names one for calls.
    #[test]
    fn two_headsets_are_never_picked_at_random() {
        let names = ["Auricolare (Wireless Stereo Headset)", "Headset (Buds2 Hands-Free AG Audio)", "Microfono (Realtek(R) Audio)"];
        assert_eq!(pick_headset(&names, None), None);
        assert_eq!(pick_headset(&names, Some("Microfono (Realtek(R) Audio)")), None);
        assert_eq!(
            pick_headset(&names, Some("Headset (Buds2 Hands-Free AG Audio)")),
            Some("Headset (Buds2 Hands-Free AG Audio)")
        );
    }

    #[test]
    fn the_microphone_in_use_is_named() {
        let names = ["Microfono (Realtek(R) Audio)", "Auricolare (Wireless Stereo Headset)"];
        assert_eq!(
            default_mic_in_use(&names, None, Some("Microfono (Realtek(R) Audio)")).as_deref(),
            Some("Auricolare (Wireless Stereo Headset)")
        );
        let plain = ["Microfono (Realtek(R) Audio)"];
        assert_eq!(default_mic_in_use(&plain, None, Some("Microfono (Realtek(R) Audio)")).as_deref(), Some("Microfono (Realtek(R) Audio)"));
        assert_eq!(default_mic_in_use(&[], None, None), None);
    }
}
