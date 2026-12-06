#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // ARK Shoulder: no MCP server modes (`--mcp`, `--notes-mcp`); the app only starts.
    nexq_lib::run()
}
